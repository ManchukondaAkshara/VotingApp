import { SignedIn, SignedOut, SignInButton, SignUpButton, UserButton, useUser } from "@clerk/clerk-react";
import { NetworkId, useWallet } from "@txnlab/use-wallet-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "react-toastify";
import * as algokit from "@algorandfoundation/algokit-utils";
import algosdk from "algosdk";
import ConnectWalletModal from "./components/ConnectWalletModal";
import { VotingClient, VotingFactory } from "./contracts/Voting";

const NETWORKS = {
  TESTNET: { id: NetworkId.TESTNET, client: algokit.AlgorandClient.testNet(), label: "Testnet" },
  MAINNET: { id: NetworkId.MAINNET, client: algokit.AlgorandClient.mainNet(), label: "Mainnet" },
} as const;

const TX_VALIDITY_WINDOW = 1_000;
const textEncoder = new TextEncoder();
const BACKEND_URL = import.meta.env.VITE_BACKEND_URL || "http://localhost:5000";
const STUDENT_EMAIL_REGEX = /^(22|23|24|25)wh[a-z0-9]+@bvrithyderabad\.edu\.in$/i;
const ROUTES = {
  HOME: "/",
  HOW_IT_WORKS: "/how-it-works",
  WORKSPACE: "/workspace",
  CREATE: "/workspace/create",
  VOTE: "/workspace/vote",
  RESULTS: "/workspace/results",
  ADMIN: "/workspace/admin",
} as const;
const ADMIN_WALLET_ADDRESS = "6JT4JAWJZSOTYYW3H6YW3YR2E7LK22FZ22HDJN6TYDJ2FBZQCXRFII5Q54";
const OPTION_SYMBOLS = ["●", "■", "▲", "◆"] as const;

interface VotingState {
  title: string;
  description: string;
  noOfOptions: number;
  options: string[];
  optionVotes: number[];
  endsAt: number;
}

interface VotingLocalState {
  votedOption?: bigint;
}

const formatAddress = (address: string) => `${address.slice(0, 4)}...${address.slice(-4)}`;
const getErrorMessage = (error: unknown) => (error instanceof Error ? error.message : typeof error === "string" ? error : "Something went wrong");
const isAlreadyOptedInError = (error: unknown) => getErrorMessage(error).toLowerCase().includes("has already opted in to app");
const isVoterMustOptInError = (error: unknown) => {
  const message = getErrorMessage(error).toLowerCase();
  return message.includes("voter must opt in first") || message.includes("app_opted_in");
};
const isLowBalanceError = (error: unknown) => {
  const message = getErrorMessage(error).toLowerCase();
  return message.includes("balance 0 below min") || (message.includes("below min") && message.includes("balance"));
};
const isBackendConnectionError = (error: unknown) => {
  const message = getErrorMessage(error).toLowerCase();
  return (
    message.includes("ssl routines") ||
    message.includes("alert number 80") ||
    message.includes("failed to fetch") ||
    message.includes("networkerror") ||
    message.includes("network request failed") ||
    message.includes("load failed") ||
    message.includes("fetch failed")
  );
};
const isUnapprovedVoterError = (error: unknown) => {
  const message = getErrorMessage(error).toLowerCase();
  return (
    message.includes("approved_applicant_id_hash") ||
    message.includes("app_local_get_ex") ||
    message.includes("sender is not approved to vote")
  );
};
const normalizeAddress = (address: string) => address.trim().toUpperCase();
const formatAlgoAmount = (microAlgos: number | null) => (microAlgos === null ? "Not available" : `${(microAlgos / 1_000_000).toFixed(6)} ALGO`);
const showAlertMessage = (message: string) => window.alert(message);
const isValidStudentEmail = (email: string) => STUDENT_EMAIL_REGEX.test(email.trim().toLowerCase());
const deriveRollNumberFromEmail = (email: string) => {
  const normalizedEmail = email.trim().toLowerCase();
  const localPart = normalizedEmail.split("@")[0] || "";
  const yearCode = localPart.slice(0, 2);
  const trailingDigitsMatch = localPart.match(/(\d{4})$/);
  const trailingDigits = trailingDigitsMatch?.[1] || "";

  if (!yearCode || !trailingDigits) return "";
  return `${yearCode}${trailingDigits}`;
};

const formatTimestamp = (timestamp: number): string => {
  const date = new Date(timestamp * 1000);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  const hours = String(date.getHours()).padStart(2, "0");
  const minutes = String(date.getMinutes()).padStart(2, "0");
  return `${year}-${month}-${day}T${hours}:${minutes}`;
};

const getRegisteredRollNumberBoxName = async (rollNumber: string): Promise<Uint8Array> => {
  const hashBuffer = await crypto.subtle.digest("SHA-256", textEncoder.encode(rollNumber));
  const hash = new Uint8Array(hashBuffer);
  const prefix = textEncoder.encode("registered_applicant_id_hashes");
  const name = new Uint8Array(prefix.length + hash.length);
  name.set(prefix, 0);
  name.set(hash, prefix.length);
  return name;
};

const adminRequestHeaders = {
  "Content-Type": "application/json",
  "x-user-role": "admin",
};

const createVoterRequest = async ({
  appId,
  email,
  walletAddress,
}: {
  appId: number;
  email: string;
  walletAddress: string;
}) => {
  const response = await fetch(`${BACKEND_URL}/api/voters/request`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ appId, email, walletAddress }),
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.message || "Unable to create voter request");
  return data;
};

const validateVoterRecord = async ({
  appId,
  email,
  rollNumber,
  walletAddress,
}: {
  appId: number;
  email: string;
  rollNumber: string;
  walletAddress: string;
}) => {
  const response = await fetch(`${BACKEND_URL}/api/voters/validate`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ appId, email, rollNumber, walletAddress }),
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.message || "Unable to validate voter record");
  return data;
};

const markVoterRecordAsVoted = async ({
  appId,
  email,
  rollNumber,
  votedOption,
  walletAddress,
}: {
  appId: number;
  email: string;
  rollNumber: string;
  votedOption: number;
  walletAddress: string;
}) => {
  const response = await fetch(`${BACKEND_URL}/api/voters/mark-voted`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ appId, email, rollNumber, votedOption, walletAddress }),
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.message || "Unable to update vote status");
  return data;
};

const fetchVoterRequests = async (appId: number, status?: string) => {
  const query = status ? `?status=${encodeURIComponent(status)}` : "";
  const response = await fetch(`${BACKEND_URL}/api/voters/${appId}${query}`, {
    headers: { "x-user-role": "admin" },
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.message || "Unable to load voter requests");
  return data.voters ?? [];
};

const approveVoterRequest = async (id: string) => {
  const response = await fetch(`${BACKEND_URL}/api/voters/${id}/approve`, {
    method: "POST",
    headers: adminRequestHeaders,
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.message || "Unable to approve voter request");
  return data;
};

const App = () => {
  const { wallets, activeAccount, transactionSigner, setActiveNetwork } = useWallet();
  const { user } = useUser();
  const previousUserIdRef = useRef<string | null>(null);

  const [isModalOpen, setIsModalOpen] = useState(false);
  const [currentRoute, setCurrentRoute] = useState(() => window.location.pathname || ROUTES.HOME);
  const [network, setNetwork] = useState<keyof typeof NETWORKS>("TESTNET");
  const [votingId, setVotingId] = useState(0);
  const [appId, setAppId] = useState(0);
  const [isCreating, setIsCreating] = useState("");
  const [resultsChartType, setResultsChartType] = useState<"bar" | "pie" | "summary">("bar");
  const [selectedVoteOption, setSelectedVoteOption] = useState(1);
  const [votedOption, setVotedOption] = useState(0);
  const [voterEmail, setVoterEmail] = useState("");
  const [applicantId, setApplicantId] = useState("");
  const [isOptingInWallet, setIsOptingInWallet] = useState(false);
  const [requestStatus, setRequestStatus] = useState<"idle" | "pending" | "approved">("idle");
  const [pendingRequests, setPendingRequests] = useState<Array<{ _id: string; email: string; walletAddress: string; status: string; rollNumber?: string }>>([]);
  const [isApprovingRequestId, setIsApprovingRequestId] = useState("");
  const [isApprovingAllRequests, setIsApprovingAllRequests] = useState(false);
  const [creatorAddress, setCreatorAddress] = useState("");
  const [isLoadingCreator, setIsLoadingCreator] = useState(false);
  const [walletBalance, setWalletBalance] = useState<number | null>(null);
  const [appAccountBalance, setAppAccountBalance] = useState<number | null>(null);
  const [votingState, setVotingState] = useState<VotingState>({
    title: "",
    description: "",
    noOfOptions: 2,
    options: ["", "", "", ""],
    optionVotes: [0, 0, 0, 0],
    endsAt: Math.floor(Date.now() / 1000),
  });

  const client = useMemo(() => NETWORKS[network.toUpperCase() as keyof typeof NETWORKS].client, [network]);
  const currentVotingAppId = appId || votingId;
  const primaryEmail = user?.primaryEmailAddress?.emailAddress?.toLowerCase() ?? "";
  const clerkRole = typeof user?.publicMetadata?.role === "string" ? user.publicMetadata.role.toLowerCase() : "";
  const isClerkAdmin = clerkRole === "admin";
  const isConfiguredAdminWallet = !!activeAccount && normalizeAddress(activeAccount.address) === normalizeAddress(ADMIN_WALLET_ADDRESS);
  const isChainCreator = !!activeAccount && !!creatorAddress && normalizeAddress(activeAccount.address) === normalizeAddress(creatorAddress);
  const canAccessAdminDashboard = isClerkAdmin && isConfiguredAdminWallet;
  const roleLabel = canAccessAdminDashboard
    ? "Admin"
    : isClerkAdmin
      ? "Admin Email / Wrong Wallet"
      : isChainCreator
        ? "Creator Wallet"
        : "Voter / Viewer";
  const appAccountAddress = currentVotingAppId ? algosdk.getApplicationAddress(currentVotingAppId) : "";

  const navigateTo = (route: string) => {
    if (window.location.pathname !== route) {
      window.history.pushState({}, "", route);
    }
    setCurrentRoute(route);
  };

  const refreshPendingRequests = async () => {
    if (!currentVotingAppId || !canAccessAdminDashboard) {
      setPendingRequests([]);
      return;
    }

    const requests = await fetchVoterRequests(currentVotingAppId, "pending");
    setPendingRequests(requests);
  };

  useEffect(() => {
    setActiveNetwork(NETWORKS[network.toUpperCase() as keyof typeof NETWORKS].id);
  }, [network, setActiveNetwork]);

  useEffect(() => {
    setVoterEmail(primaryEmail);
  }, [primaryEmail]);

  useEffect(() => {
    const handlePopState = () => setCurrentRoute(window.location.pathname || ROUTES.HOME);
    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, []);

  useEffect(() => {
    const currentUserId = user?.id ?? null;
    const previousUserId = previousUserIdRef.current;

    const disconnectAllWallets = async () => {
      await Promise.all(
        wallets.map(async (wallet) => {
          if (wallet.isConnected) {
            await wallet.disconnect();
          }
        }),
      );
      setIsModalOpen(false);
      toast.info("Previous wallet session was disconnected for the new user.");
    };

    if (previousUserId && currentUserId && previousUserId !== currentUserId) {
      void disconnectAllWallets();
    }

    if (previousUserId && !currentUserId) {
      void disconnectAllWallets();
    }

    previousUserIdRef.current = currentUserId;
  }, [user?.id, wallets]);

  useEffect(() => {
    if (currentRoute === ROUTES.ADMIN && !canAccessAdminDashboard) {
      navigateTo(ROUTES.WORKSPACE);
    }
  }, [currentRoute, canAccessAdminDashboard]);

  useEffect(() => {
    const loadRequests = async () => {
      if (!currentVotingAppId || !canAccessAdminDashboard) {
        setPendingRequests([]);
        return;
      }

      try {
        const requests = await fetchVoterRequests(currentVotingAppId, "pending");
        setPendingRequests(requests);
      } catch (error) {
        toast.error(getErrorMessage(error));
      }
    };

    void loadRequests();
  }, [currentVotingAppId, canAccessAdminDashboard]);

  useEffect(() => {
    if (!currentVotingAppId || !canAccessAdminDashboard || currentRoute !== ROUTES.ADMIN) return;

    const interval = window.setInterval(() => {
      void refreshPendingRequests().catch((error) => {
        toast.error(getErrorMessage(error));
      });
    }, 5000);

    return () => window.clearInterval(interval);
  }, [currentVotingAppId, canAccessAdminDashboard, currentRoute]);

  useEffect(() => {
    setRequestStatus("idle");
    setApplicantId("");
  }, [currentVotingAppId, primaryEmail]);

  useEffect(() => {
    const loadCreator = async () => {
      if (!currentVotingAppId) return setCreatorAddress("");
      try {
        setIsLoadingCreator(true);
        const app = await client.client.algod.getApplicationByID(currentVotingAppId).do();
        setCreatorAddress((app.params.creator as string | undefined) ?? "");
      } catch {
        setCreatorAddress("");
      } finally {
        setIsLoadingCreator(false);
      }
    };
    void loadCreator();
  }, [client, currentVotingAppId]);

  useEffect(() => {
    const loadBalances = async () => {
      try {
        if (activeAccount?.address) {
          const account = await client.client.algod.accountInformation(activeAccount.address).do();
          setWalletBalance(Number(account.amount ?? 0));
        } else {
          setWalletBalance(null);
        }

        if (appAccountAddress) {
          const appAccount = await client.client.algod.accountInformation(appAccountAddress).do();
          setAppAccountBalance(Number(appAccount.amount ?? 0));
        } else {
          setAppAccountBalance(null);
        }
      } catch {
        if (!activeAccount?.address) setWalletBalance(null);
        if (!appAccountAddress) setAppAccountBalance(null);
      }
    };

    void loadBalances();
  }, [activeAccount?.address, appAccountAddress, client]);

  const ensureConnectedWalletOptedIn = async (votingClient: VotingClient): Promise<"already" | "opted_in"> => {
    if (!activeAccount) throw new Error("Please connect wallet first");
    try {
      await votingClient.state.local(activeAccount.address).getAll();
      return "already";
    } catch {
      try {
        await votingClient.send.optIn.optIn({
          args: [],
          sender: activeAccount.address,
          signer: transactionSigner,
          validityWindow: TX_VALIDITY_WINDOW,
          maxRoundsToWaitForConfirmation: 3,
        });
        return "opted_in";
      } catch (error) {
        if (isAlreadyOptedInError(error)) return "already";
        throw error;
      }
    }
  };

  const ensureActiveAccountIsCreator = async (votingAppId: number) => {
    if (!activeAccount) throw new Error("Please connect wallet first");
    const appCreator =
      creatorAddress ||
      ((await client.client.algod.getApplicationByID(votingAppId).do()).params.creator as string | undefined) ||
      "";
    if (!appCreator) throw new Error(`Unable to determine creator for app ${votingAppId}`);
    if (normalizeAddress(activeAccount.address) !== normalizeAddress(appCreator)) {
      throw new Error(`Only the creator wallet ${formatAddress(appCreator)} can register voters for app ${votingAppId}`);
    }
  };

  const registerSingleVoter = async (votingClient: VotingClient, voterAddress: string, rollNumber: string) => {
    await votingClient.send.registerVoter({
      args: { voter: voterAddress, applicantId: rollNumber },
      sender: activeAccount!.address,
      signer: transactionSigner,
      accountReferences: [voterAddress],
      boxReferences: [{ appId: BigInt(currentVotingAppId), name: await getRegisteredRollNumberBoxName(rollNumber) }],
      validityWindow: TX_VALIDITY_WINDOW,
      maxRoundsToWaitForConfirmation: 3,
    });
  };

  const createVoting = async () => {
    setIsCreating("Creating voting app...");
    try {
      if (!activeAccount) throw new Error("Please connect wallet first");
      if (!votingState.title) throw new Error("Title is required");
      if (!votingState.description) throw new Error("Description is required");
      if (votingState.endsAt <= Math.floor(Date.now() / 1000)) {
        showAlertMessage("Please choose a future end time for the election.");
        return;
      }

      const votingFactory = new VotingFactory({
        algorand: client,
        defaultSender: activeAccount.address,
        defaultSigner: transactionSigner,
      });

      const deployResult = await votingFactory.send.create.bare();
      const createdAppId = deployResult.result.appId;
      const votingClient = new VotingClient({ algorand: client, appId: createdAppId, defaultSigner: transactionSigner });

      await votingClient.send.createVote({
        args: {
          title: votingState.title,
          description: votingState.description,
          noOfOptions: votingState.noOfOptions,
          option1: votingState.options[0],
          option2: votingState.options[1],
          option3: votingState.options[2],
          option4: votingState.options[3],
          endsAt: votingState.endsAt,
        },
        sender: activeAccount.address,
        signer: transactionSigner,
        validityWindow: TX_VALIDITY_WINDOW,
      });

      setAppId(Number(createdAppId));
      setVotingId(Number(createdAppId));
      navigateTo(ROUTES.ADMIN);
      toast.success("Voting app created successfully");
    } catch (error: any) {
      const message = getErrorMessage(error);
      if (message.toLowerCase().includes("invalid end time")) showAlertMessage("Please choose a future end time for the election.");
      else toast.error(message);
    } finally {
      setIsCreating("");
    }
  };

  const fetchVoting = async () => {
    try {
      if (!activeAccount) throw new Error("Please connect wallet first");
      if (!votingId) throw new Error("Voting ID is required");

      const votingClient = new VotingClient({ algorand: client, appId: BigInt(votingId), defaultSigner: transactionSigner });
      const state = await votingClient.state.global.getAll();

      setVotingState({
        title: state.title?.asString() ?? "",
        description: state.description?.asString() ?? "",
        noOfOptions: Number(state.noOfOptions),
        options: [state.option1?.asString() ?? "", state.option2?.asString() ?? "", state.option3?.asString() ?? "", state.option4?.asString() ?? ""],
        optionVotes: [Number(state.option1Votes), Number(state.option2Votes), Number(state.option3Votes), Number(state.option4Votes)],
        endsAt: Number(state.endsAt),
      });

      try {
        const localState = (await votingClient.state.local(activeAccount.address).getAll()) as VotingLocalState;
        setVotedOption(Number(localState.votedOption ?? 0));
      } catch {
        setVotedOption(0);
      }

      navigateTo(ROUTES.VOTE);
      toast.success("Voting app loaded");
    } catch (error: any) {
      toast.error(error.message);
    }
  };

  const submitVote = async () => {
    try {
      if (!activeAccount) throw new Error("Please connect wallet first");
      if (!selectedVoteOption) throw new Error("Please select an option to vote");
      if (!voterEmail.trim()) throw new Error("Student email is required");
      if (!applicantId.trim()) throw new Error("Roll number is required");
      if (!currentVotingAppId) throw new Error("Create or fetch a voting app first");
      if (!primaryEmail) throw new Error("Signed-in email is required before voting");
      if (!isValidStudentEmail(voterEmail)) {
        showAlertMessage("College email is required.");
        return;
      }
      if (voterEmail.trim().toLowerCase() !== primaryEmail) {
        showAlertMessage("The student email must match the signed-in Clerk email.");
        return;
      }
      if (votingState.endsAt <= Math.floor(Date.now() / 1000)) {
        showAlertMessage("Voting has already ended for this election.");
        return;
      }

      await validateVoterRecord({
        appId: currentVotingAppId,
        email: voterEmail.trim().toLowerCase(),
        rollNumber: applicantId.trim(),
        walletAddress: activeAccount.address,
      });

      const votingClient = new VotingClient({ algorand: client, appId: BigInt(currentVotingAppId), defaultSigner: transactionSigner });
      await ensureConnectedWalletOptedIn(votingClient);
      await votingClient.send.vote({
        args: { option: selectedVoteOption, applicantId: applicantId.trim() },
        sender: activeAccount.address,
        signer: transactionSigner,
        validityWindow: TX_VALIDITY_WINDOW,
        maxRoundsToWaitForConfirmation: 3,
      });
      await markVoterRecordAsVoted({
        appId: currentVotingAppId,
        email: voterEmail.trim().toLowerCase(),
        rollNumber: applicantId.trim(),
        votedOption: selectedVoteOption,
        walletAddress: activeAccount.address,
      });
      toast.success("Vote submitted successfully");
      await fetchVoting();
    } catch (error: any) {
      const message = getErrorMessage(error);
      if (message.toLowerCase().includes("voting has ended")) showAlertMessage("Voting has already ended for this election.");
      else if (message.toLowerCase().includes("roll number")) showAlertMessage("Invalid roll number.");
      else if (message.toLowerCase().includes("pending admin approval")) showAlertMessage("Your voter request is still pending admin approval.");
      else if (isUnapprovedVoterError(error)) showAlertMessage("This wallet is not registered for voting yet. Ask the admin to approve and register this wallet first.");
      else if (isBackendConnectionError(error)) showAlertMessage("Unable to reach the backend right now. Check that the backend server is running and the connection URL is correct.");
      else toast.error(message);
    }
  };

  const approveRequest = async (requestId: string, requestWallet: string, requestEmail: string) => {
    try {
      if (!activeAccount) throw new Error("Please connect wallet first");
      if (!currentVotingAppId) throw new Error("Create or fetch a voting app first");
      const rollNumber = deriveRollNumberFromEmail(requestEmail);
      if (!rollNumber) throw new Error("Unable to derive roll number from the voter email");

      setIsApprovingRequestId(requestId);
      await ensureActiveAccountIsCreator(currentVotingAppId);

      const votingClient = new VotingClient({ algorand: client, appId: BigInt(currentVotingAppId), defaultSigner: transactionSigner });
      await registerSingleVoter(votingClient, requestWallet, rollNumber);
      await approveVoterRequest(requestId);
      setPendingRequests((prev) => prev.filter((request) => request._id !== requestId));
      if (requestEmail === voterEmail.trim().toLowerCase()) {
        setRequestStatus("approved");
      }
      toast.success("Voter request approved successfully");
    } catch (error: any) {
      if (isVoterMustOptInError(error)) {
        showAlertMessage(`Wallet ${formatAddress(requestWallet)} must connect and opt in before approval.`);
      } else if (isLowBalanceError(error)) {
        showAlertMessage("Fund the app account before registering voters.");
      } else if (isBackendConnectionError(error)) {
        showAlertMessage("Unable to reach the backend right now. Check that the backend server is running and the connection URL is correct.");
      } else {
        toast.error(error.message);
      }
    } finally {
      setIsApprovingRequestId("");
    }
  };

  const approveAllRequests = async () => {
    try {
      if (!pendingRequests.length) {
        throw new Error("No pending requests to approve");
      }

      setIsApprovingAllRequests(true);

      for (const request of pendingRequests) {
        await approveRequest(request._id, request.walletAddress, request.email);
      }

      setPendingRequests([]);
      toast.success("All pending requests approved successfully");
    } catch (error) {
      if (isBackendConnectionError(error)) showAlertMessage("Unable to reach the backend right now. Check that the backend server is running and the connection URL is correct.");
      else toast.error(getErrorMessage(error));
    } finally {
      setIsApprovingAllRequests(false);
    }
  };

  const optInConnectedWallet = async () => {
    try {
      if (!activeAccount) throw new Error("Please connect wallet first");
      if (!currentVotingAppId) throw new Error("Create or fetch a voting app first");
      if (!voterEmail.trim()) throw new Error("Student email is required");
      if (!primaryEmail) throw new Error("Signed-in email is required before opt-in");
      if (!isValidStudentEmail(voterEmail)) {
        showAlertMessage("College email is required.");
        return;
      }
      if (voterEmail.trim().toLowerCase() !== primaryEmail) {
        showAlertMessage("The student email must match the signed-in Clerk email.");
        return;
      }
      setIsOptingInWallet(true);
      const votingClient = new VotingClient({ algorand: client, appId: BigInt(currentVotingAppId), defaultSigner: transactionSigner });
      const status = await ensureConnectedWalletOptedIn(votingClient);
      const request = await createVoterRequest({
        appId: currentVotingAppId,
        email: voterEmail.trim().toLowerCase(),
        walletAddress: activeAccount.address,
      });
      setRequestStatus(request.voter?.status === "approved" ? "approved" : "pending");
      toast[status === "already" ? "info" : "success"](
        status === "already" ? `Wallet ${formatAddress(activeAccount.address)} is already opted in` : `Wallet ${formatAddress(activeAccount.address)} opted in successfully`,
      );
      toast.info(request.voter?.status === "approved" ? "Your wallet is already approved for this election." : "Your voter request was sent to the admin dashboard.");
    } catch (error: any) {
      if (isLowBalanceError(error)) showAlertMessage("This connected wallet needs Testnet ALGO before it can opt in.");
      else if (getErrorMessage(error).toLowerCase().includes("already voted")) showAlertMessage("Already voted.");
      else if (isBackendConnectionError(error)) showAlertMessage("Unable to send your voter request right now. Check that the backend server is running and reachable.");
      else toast.error(error.message);
    } finally {
      setIsOptingInWallet(false);
    }
  };

  const copyText = async (value: string, label: string) => {
    try {
      await navigator.clipboard.writeText(value);
      toast.success(`${label} copied`);
    } catch {
      toast.error(`Unable to copy ${label.toLowerCase()}`);
    }
  };

  const renderPublicHome = () => (
    <>
      <section className="hero-section">
        <div className="hero-copy hero-copy-dark">
          <span className="eyebrow hero-eyebrow">Professional eVoting</span>
          <h1>We make campus elections secure, simple, and ready for real participation.</h1>
          <p>Votte is a professional blue-and-white voting platform for colleges that combines Clerk authentication, Algorand wallets, and creator-controlled voter approval into one polished experience.</p>
          <div className="hero-actions">
            <SignedOut>
              <SignUpButton mode="modal">
                <button className="primary-btn">Try It Free</button>
              </SignUpButton>
              <SignInButton mode="modal">
                <button className="secondary-btn">Login</button>
              </SignInButton>
            </SignedOut>
            <SignedIn>
              <button className="secondary-btn" onClick={() => navigateTo(ROUTES.WORKSPACE)}>Open Workspace</button>
            </SignedIn>
          </div>
        </div>
        <div className="hero-panel hero-visual-panel">
          <div className="hero-visual">
            <div className="hero-visual-backdrop"></div>
            <div className="hero-ballot-card">
              <span className="hero-ballot-title">Election Access</span>
              <div className="hero-ballot-line"></div>
              <div className="hero-ballot-line short"></div>
              <div className="hero-ballot-seal">Verified</div>
            </div>
            <div className="hero-ballot-box">
              <div className="hero-ballot-slot"></div>
              <div className="hero-ballot-sheet"></div>
              <div className="hero-lock"></div>
            </div>
          </div>
        </div>
      </section>

      <section className="why-section why-section-dark">
        <div className="section-heading">
          <span className="eyebrow why-eyebrow">Why Choose Us</span>
          <h2>Why Choose Us?</h2>
          <p className="why-subtitle">Right2Vote is the best eVoting software due to following reasons</p>
        </div>

        <section className="feature-grid feature-grid-dark">
          <article className="feature-card feature-card-dark">
            <div className="feature-icon">01</div>
          <h3>100% Secure</h3>
          <p>Clerk sign-in, creator-controlled voter registration, and wallet-based voting keep the election flow protected.</p>
        </article>
          <article className="feature-card feature-card-dark">
            <div className="feature-icon">02</div>
          <h3>Easy To Use</h3>
          <p>Admins can create and manage elections quickly, while voters only need to connect, opt in once, and cast a ballot.</p>
        </article>
          <article className="feature-card feature-card-dark">
            <div className="feature-icon">03</div>
          <h3>Transparent Access</h3>
          <p>Every vote is tied to an approved wallet and roll number, giving your campus a cleaner and more accountable process.</p>
        </article>
        </section>
      </section>

      <section className="results-section">
        <div className="section-heading results-heading">
          <span className="eyebrow">Indisputable Results</span>
          <h2>Secure and trustworthy election outcomes for every campus vote.</h2>
        </div>
        <div className="results-grid">
          <div className="results-copy">
            <p>We're an independent voting workflow built to keep access controlled, ballots protected, and results easy to trust.</p>
            <p>Admins approve real voter wallets, students authenticate cleanly, and every eligible vote is recorded through a transparent on-chain process.</p>
            <div className="hero-actions">
              <SignedOut>
                <SignUpButton mode="modal">
                  <button className="primary-btn">Start an Election</button>
                </SignUpButton>
              </SignedOut>
              <SignedIn>
                <button className="secondary-btn" onClick={() => navigateTo(ROUTES.WORKSPACE)}>Go to Workspace</button>
              </SignedIn>
            </div>
          </div>
          <div className="results-visual">
            <div className="results-shield"></div>
            <div className="results-box">
              <div className="results-box-front"></div>
              <div className="results-ballot ballot-one"></div>
              <div className="results-ballot ballot-two"></div>
              <div className="results-ballot ballot-three"></div>
            </div>
          </div>
        </div>
      </section>
    </>
  );

  const renderHowItWorksPage = () => (
    <section className="how-page">
      <div className="section-heading how-heading">
        <span className="eyebrow">How It Works</span>
        <h2>Follow the election process step by step.</h2>
        <p>From admin setup to final vote casting, each step is simple, verified, and easy to follow for your users.</p>
      </div>

      <div className="how-steps">
        <article className="how-step-card">
          <div className="how-step-copy">
            <span className="how-step-number">1</span>
            <h3>Admin signs in and creates the election</h3>
            <p>The admin logs in with the approved email, connects the official admin wallet, creates the voting app, and prepares the ballot options.</p>
          </div>
          <div className="how-step-visual government-visual">
            <div className="how-screen">
              <div className="how-screen-line"></div>
              <div className="how-screen-line short"></div>
              <div className="how-screen-badge">Create</div>
            </div>
          </div>
        </article>

        <article className="how-step-card reverse">
          <div className="how-step-copy">
            <span className="how-step-number">2</span>
            <h3>Admin registers approved voter wallets</h3>
            <p>Each voter is mapped to a valid wallet address and roll number. Only approved wallet and roll-number pairs are allowed to participate.</p>
          </div>
          <div className="how-step-visual mobile-visual">
            <div className="how-phone">
              <div className="how-phone-dot"></div>
              <div className="how-phone-list"></div>
              <div className="how-phone-list short"></div>
            </div>
          </div>
        </article>

        <article className="how-step-card">
          <div className="how-step-copy">
            <span className="how-step-number">3</span>
            <h3>Voter connects wallet and opts in once</h3>
            <p>The voter logs in, clicks Connect Wallet, scans the Pera Wallet connection prompt or approves it in the Pera app, then completes the one-time opt-in step so the app can store voting eligibility on-chain.</p>
          </div>
          <div className="how-step-visual identity-visual">
            <div className="how-avatar"></div>
            <div className="how-check"></div>
          </div>
        </article>

        <article className="how-step-card reverse">
          <div className="how-step-copy">
            <span className="how-step-number">4</span>
            <h3>Voter enters roll number and casts the ballot</h3>
            <p>After approval, the voter enters the registered roll number, selects an option, and submits the vote securely from the same approved wallet.</p>
          </div>
          <div className="how-step-visual ballot-visual">
            <div className="how-ballot-box">
              <div className="how-ballot-paper"></div>
            </div>
          </div>
        </article>
      </div>
    </section>
  );

  const renderWorkspaceHome = () => (
    <section className="workspace-grid">
      <article className="workspace-card">
        <span className="card-kicker">Welcome</span>
        <h2>Hello{user?.firstName ? `, ${user.firstName}` : ""}</h2>
        <p>Use the tabs to create an election, load an app, manage approved wallets, or enter the voter experience.</p>
        <div className="status-list">
          <div className="status-pill">Current app: {currentVotingAppId || "Not loaded yet"}</div>
          <div className="status-pill">Wallet: {activeAccount ? formatAddress(activeAccount.address) : "Not connected"}</div>
          <div className="status-pill">Role: {roleLabel}</div>
          <div className="status-pill">Wallet balance: {formatAlgoAmount(walletBalance)}</div>
        </div>
        {activeAccount && (
          <div className="compact-meta">
            <div className="compact-meta-row">
              <span>Full wallet</span>
              <strong>{activeAccount.address}</strong>
            </div>
            <div className="compact-meta-actions">
              <button className="secondary-btn inline-btn" onClick={() => void copyText(activeAccount.address, "Wallet address")}>Copy Wallet</button>
            </div>
          </div>
        )}
      </article>
      <article className="workspace-card workspace-card-accent">
        <span className="card-kicker">Current Status</span>
        <h2>Operational Notes</h2>
        <p>Fund the app account before registration. Each added voter increases the app account minimum balance because of box storage.</p>
        <div className="status-list">
          <div className="status-pill">App account balance: {formatAlgoAmount(appAccountBalance)}</div>
        </div>
        {appAccountAddress && (
          <div className="compact-meta">
            <div className="compact-meta-row">
              <span>App account</span>
              <strong>{appAccountAddress}</strong>
            </div>
            <div className="compact-meta-actions">
              <button className="secondary-btn inline-btn" onClick={() => void copyText(appAccountAddress, "App account")}>Copy App Account</button>
              <button className="secondary-btn inline-btn" onClick={() => void copyText(String(currentVotingAppId), "App ID")}>Copy App ID</button>
            </div>
          </div>
        )}
      </article>
    </section>
  );

  const renderCreatePage = () => (
    <section className="workspace-grid">
      <article className="workspace-card">
        <span className="card-kicker">Admin Action</span>
        <h2>Create Voting App</h2>
        <div className="form-grid">
          <div className="input_div">
            <label>Election Title</label>
            <input value={votingState.title} onChange={(e) => setVotingState((prev) => ({ ...prev, title: e.target.value }))} className="input_1" />
          </div>
          <div className="input_div">
            <label>Description</label>
            <input value={votingState.description} onChange={(e) => setVotingState((prev) => ({ ...prev, description: e.target.value }))} className="input_1" />
          </div>
          <div className="input_div">
            <label>Number of Options</label>
            <input type="number" min={2} max={4} value={votingState.noOfOptions} onChange={(e) => setVotingState((prev) => ({ ...prev, noOfOptions: Number(e.target.value) }))} className="input_1" />
          </div>
          <div className="input_div">
            <label>Ends At</label>
            <input type="datetime-local" value={formatTimestamp(votingState.endsAt)} onChange={(e) => setVotingState((prev) => ({ ...prev, endsAt: new Date(e.target.value).getTime() / 1000 }))} className="input_1" />
          </div>
        </div>
        {votingState.options.slice(0, votingState.noOfOptions).map((option, index) => (
          <div key={index} className="input_div">
            <label>Option {index + 1}</label>
            <input
              value={option}
              onChange={(e) =>
                setVotingState((prev) => ({ ...prev, options: prev.options.map((current, currentIndex) => (currentIndex === index ? e.target.value : current)) }))
              }
              className="input_1"
            />
          </div>
        ))}
        <button onClick={createVoting} disabled={!!isCreating}>{isCreating || "Create Voting"}</button>
      </article>

      <article className="workspace-card">
        <span className="card-kicker">Funding</span>
        <h2>App Account</h2>
        <p>Every created app gets its own Algorand address. Fund it before registering voters.</p>
        <div className="status-list">
          <div className="status-pill">App ID: {currentVotingAppId || "Not created yet"}</div>
          <div className="status-pill">App account balance: {formatAlgoAmount(appAccountBalance)}</div>
        </div>
        {appAccountAddress && (
          <div className="compact-meta">
            <div className="compact-meta-row">
              <span>App account</span>
              <strong>{appAccountAddress}</strong>
            </div>
            <div className="compact-meta-actions">
            <button className="secondary-btn" onClick={() => void copyText(String(currentVotingAppId), "App ID")}>Copy App ID</button>
            <button className="secondary-btn" onClick={() => void copyText(appAccountAddress, "App account")}>Copy App Account</button>
          </div>
          </div>
        )}
      </article>
    </section>
  );

  const renderVotePage = () => {
    const hasEnded = votingState.endsAt < Date.now() / 1000;
    return (
      <section className="workspace-single">
        <article className="workspace-card">
          <span className="card-kicker">Voter Page</span>
          <h2>{votingState.title || "Fetch a voting app to continue"}</h2>
          <p>{votingState.description}</p>
          <p>Ends: {votingState.endsAt ? new Date(votingState.endsAt * 1000).toLocaleString() : "Not loaded"}</p>
          <p>Connected wallet: {activeAccount ? formatAddress(activeAccount.address) : "Not connected"}</p>
          <div className="status-list">
            <div className="status-pill">Wallet balance: {formatAlgoAmount(walletBalance)}</div>
            <div className="status-pill">App account balance: {formatAlgoAmount(appAccountBalance)}</div>
          </div>
          {activeAccount && (
            <div className="compact-meta">
              <div className="compact-meta-row">
                <span>Full wallet</span>
                <strong>{activeAccount.address}</strong>
              </div>
              <div className="compact-meta-actions">
                <button className="secondary-btn inline-btn" onClick={() => void copyText(activeAccount.address, "Wallet address")}>Copy Wallet</button>
              </div>
            </div>
          )}
          <div className="notice-card vote-flow-card">
            <strong>Voting flow</strong>
            <span>Enter your student email, connect the approved wallet, opt in once, wait for admin approval, then vote with the assigned roll number.</span>
          </div>
          <div className="input_div">
            <label>Student Email</label>
            <input value={voterEmail} onChange={(e) => setVoterEmail(e.target.value)} className="input_1" placeholder="student@college.edu" />
          </div>
          <div className="notice-card compact-note">
            <strong>Email rule:</strong> use your signed-in BVRIT Hyderabad email in the format <code>22/23/24/25 + wh + id @bvrithyderabad.edu.in</code>.
          </div>
          {requestStatus !== "idle" && (
            <div className="notice-card">
              {requestStatus === "approved" ? "Your wallet request is approved. Enter the assigned roll number to vote." : "Your wallet request is pending admin approval."}
            </div>
          )}
          <div className="compact-action-row">
            {!hasEnded && currentVotingAppId > 0 && <button disabled={isOptingInWallet || !activeAccount} onClick={optInConnectedWallet}>{isOptingInWallet ? "Opting In..." : "Opt In Connected Wallet"}</button>}
            {currentVotingAppId > 0 && <button className="secondary-btn inline-btn" onClick={() => navigateTo(ROUTES.RESULTS)}>Open Results Dashboard</button>}
          </div>
          <div className="option-list">
            {votingState.options.slice(0, votingState.noOfOptions).map((option, index) => (
              <div key={index} className="option-item">
                <div className="option-item-main">
                  <span className="option-symbol" aria-hidden="true">{OPTION_SYMBOLS[index] ?? "•"}</span>
                  <div className="option-copy">
                    <strong>{option || `Option ${index + 1}`}</strong>
                    <span>Ballot mark {OPTION_SYMBOLS[index] ?? "•"} · Option {index + 1}</span>
                  </div>
                </div>
                <span className="option-votes">{votingState.optionVotes[index]} vote{votingState.optionVotes[index] === 1 ? "" : "s"}</span>
              </div>
            ))}
          </div>
          {!hasEnded && !votedOption && currentVotingAppId > 0 && (
            <>
              <div className="input_div">
                <label>Roll Number</label>
                <input value={applicantId} onChange={(e) => setApplicantId(e.target.value)} className="input_1" placeholder="Enter your approved roll number" />
              </div>
              <div className="input_div">
                <label>Your Vote</label>
                <select onChange={(e) => setSelectedVoteOption(Number(e.target.value))} className="input_1">
                  {votingState.options.slice(0, votingState.noOfOptions).map((option, index) => <option key={index} value={index + 1}>{option}</option>)}
                </select>
              </div>
              <button onClick={submitVote}>Vote Now</button>
            </>
          )}
          {votedOption > 0 && (
            <div className="success-banner">
              Your ballot is recorded for {OPTION_SYMBOLS[votedOption - 1] ?? "•"} option {votedOption}.
            </div>
          )}
        </article>
      </section>
    );
  };

  const renderResultsPage = () => {
    const totalVotes = votingState.optionVotes.slice(0, votingState.noOfOptions).reduce((sum, votes) => sum + votes, 0);
    const leadingVotes = Math.max(...votingState.optionVotes.slice(0, votingState.noOfOptions), 0);
    const leadingIndex = votingState.optionVotes.findIndex((votes, index) => index < votingState.noOfOptions && votes === leadingVotes);
    const hasResults = currentVotingAppId > 0 && votingState.title;
    const resultSlices = votingState.options.slice(0, votingState.noOfOptions).map((option, index) => {
      const votes = votingState.optionVotes[index];
      const percent = totalVotes > 0 ? Math.round((votes / totalVotes) * 100) : 0;
      return {
        option: option || `Option ${index + 1}`,
        votes,
        percent,
        symbol: OPTION_SYMBOLS[index] ?? "•",
        color: ["#1d4ed8", "#4f46e5", "#0f766e", "#f59e0b"][index] ?? "#1d4ed8",
      };
    });
    const pieGradient = resultSlices.length
      ? `conic-gradient(${resultSlices.reduce<string[]>((parts, slice, index) => {
          const start = resultSlices.slice(0, index).reduce((sum, current) => sum + current.percent, 0);
          const end = start + slice.percent;
          parts.push(`${slice.color} ${start}% ${end}%`);
          return parts;
        }, []).join(", ")})`
      : "conic-gradient(#dbe7ff 0% 100%)";

    return (
      <section className="workspace-single">
        <article className="workspace-card">
          <span className="card-kicker">Results Dashboard</span>
          <h2>{hasResults ? `${votingState.title} Analytics` : "Load a voting app to view results"}</h2>
          <p>{hasResults ? "Track turnout, leading options, and the current vote distribution from one dashboard." : "Fetch a voting app first to see the live election summary."}</p>
          {hasResults && (
            <div className="results-toolbar">
              <div className="analytics-filter">
                <label htmlFor="chart-type">Chart Type</label>
                <select id="chart-type" value={resultsChartType} onChange={(e) => setResultsChartType(e.target.value as "bar" | "pie" | "summary")} className="input_1">
                  <option value="bar">Bar Graph</option>
                  <option value="pie">Pie Chart</option>
                  <option value="summary">Summary Cards</option>
                </select>
              </div>
            </div>
          )}
          <div className="results-dashboard-grid">
            <div className="analytics-stat">
              <span>Total Votes</span>
              <strong>{totalVotes}</strong>
            </div>
            <div className="analytics-stat">
              <span>Leading Option</span>
              <strong>{leadingIndex >= 0 ? `${OPTION_SYMBOLS[leadingIndex] ?? "•"} ${votingState.options[leadingIndex] || `Option ${leadingIndex + 1}`}` : "No votes yet"}</strong>
            </div>
            <div className="analytics-stat">
              <span>Election Status</span>
              <strong>{votingState.endsAt > Date.now() / 1000 ? "Live" : "Closed"}</strong>
            </div>
          </div>
          {hasResults && resultsChartType === "bar" && (
            <div className="analytics-chart">
              {resultSlices.map((slice, index) => {
                return (
                  <div className="analytics-row" key={index}>
                    <div className="analytics-row-top">
                      <div className="analytics-label">
                        <span className="option-symbol analytics-symbol" aria-hidden="true">{slice.symbol}</span>
                        <div>
                          <strong>{slice.option}</strong>
                          <span>{slice.votes} vote{slice.votes === 1 ? "" : "s"} · {slice.percent}%</span>
                        </div>
                      </div>
                      <span className="analytics-row-badge">{slice.percent}%</span>
                    </div>
                    <div className="analytics-bar-track">
                      <div className="analytics-bar-fill" style={{ width: `${slice.votes > 0 ? Math.max(slice.percent, 8) : 0}%`, background: `linear-gradient(90deg, ${slice.color}, #93c5fd)` }} />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
          {hasResults && resultsChartType === "pie" && (
            <div className="analytics-pie-layout">
              <div className="analytics-pie-card">
                <div className="analytics-pie-chart" style={{ background: pieGradient }} />
                <div className="analytics-pie-center">{totalVotes} Votes</div>
              </div>
              <div className="analytics-legend">
                {resultSlices.map((slice, index) => (
                  <div className="analytics-legend-row" key={index}>
                    <span className="analytics-legend-dot" style={{ background: slice.color }} />
                    <strong>{slice.option}</strong>
                    <span>{slice.percent}%</span>
                  </div>
                ))}
              </div>
            </div>
          )}
          {hasResults && resultsChartType === "summary" && (
            <div className="analytics-summary-grid">
              {resultSlices.map((slice, index) => (
                <div className="analytics-summary-card" key={index}>
                  <span className="option-symbol analytics-symbol" aria-hidden="true">{slice.symbol}</span>
                  <strong>{slice.option}</strong>
                  <span>{slice.votes} vote{slice.votes === 1 ? "" : "s"}</span>
                  <em>{slice.percent}% of turnout</em>
                </div>
              ))}
            </div>
          )}
        </article>
      </section>
    );
  };

  const renderAdminPage = () => (
    <section className="workspace-single">
      <article className="workspace-card">
        <span className="card-kicker">Admin Dashboard</span>
        <h2>Pending Voter Requests</h2>
        <p>Only the creator wallet for this app can approve incoming voter requests and assign roll numbers.</p>
        <div className="admin-meta-grid">
          <div className="admin-meta-card">
            <span className="admin-meta-label">App creator</span>
            <strong>{isLoadingCreator ? "Checking..." : creatorAddress || "Load an app first"}</strong>
          </div>
          <div className="admin-meta-card">
            <span className="admin-meta-label">Connected wallet</span>
            <strong>{activeAccount ? formatAddress(activeAccount.address) : "Not connected"}</strong>
          </div>
          <div className="admin-meta-card">
            <span className="admin-meta-label">Wallet balance</span>
            <strong>{formatAlgoAmount(walletBalance)}</strong>
          </div>
          <div className="admin-meta-card">
            <span className="admin-meta-label">App account balance</span>
            <strong>{formatAlgoAmount(appAccountBalance)}</strong>
          </div>
        </div>
        {!currentVotingAppId && <div className="notice-card">Create or fetch a voting app first.</div>}
        {currentVotingAppId > 0 && !canAccessAdminDashboard && (
          <div className="notice-card">
            {isClerkAdmin ? `This email is admin, but the connected wallet must be ${formatAddress(ADMIN_WALLET_ADDRESS)} to open the admin panel.` : "Admin access is locked for this account."}
          </div>
        )}
        {currentVotingAppId > 0 && canAccessAdminDashboard && (
          <>
            <div className="admin-summary-grid">
              {activeAccount && (
                <div className="compact-meta admin-compact-meta">
                  <div className="compact-meta-row">
                    <span>Full wallet</span>
                    <strong>{activeAccount.address}</strong>
                  </div>
                  <div className="compact-meta-actions">
                    <button className="secondary-btn inline-btn" onClick={() => void copyText(activeAccount.address, "Wallet address")}>Copy Wallet</button>
                  </div>
                </div>
              )}
              <div className="compact-meta admin-compact-meta">
                <div className="compact-meta-row">
                  <span>App account</span>
                  <strong>{appAccountAddress || "Load an app first"}</strong>
                </div>
                <div className="compact-meta-actions">
                  <button className="secondary-btn inline-btn" onClick={() => void copyText(appAccountAddress, "App account")}>Copy App Account</button>
                  <button className="secondary-btn inline-btn" onClick={() => void copyText(String(currentVotingAppId), "App ID")}>Copy App ID</button>
                </div>
              </div>
            </div>
            <div className="notice-card compact-note">
              <strong>Fund the app account first.</strong> Box storage increases minimum balance whenever you register new voters.
            </div>
            <div className="compact-action-row admin-toolbar">
              <button className="secondary-btn inline-btn" onClick={() => void refreshPendingRequests()}>Refresh Requests</button>
              <button className="primary-btn inline-btn" disabled={!pendingRequests.length || isApprovingAllRequests} onClick={() => void approveAllRequests()}>
                {isApprovingAllRequests ? "Approving All..." : "Approve All Requests"}
              </button>
            </div>
            {pendingRequests.length === 0 ? (
              <div className="notice-card">No pending voter requests for this election yet.</div>
            ) : (
              <div className="request-list">
                {pendingRequests.map((request) => (
                  <div className="request-card" key={request._id}>
                    <div className="request-card-copy">
                      <strong>{request.email}</strong>
                      <span className="request-wallet">{request.walletAddress}</span>
                      <span className="request-roll">Generated roll number: {deriveRollNumberFromEmail(request.email) || "Not available"}</span>
                    </div>
                    <div className="request-card-actions">
                      <button
                        className="primary-btn inline-btn"
                        disabled={isApprovingRequestId === request._id || isApprovingAllRequests}
                        onClick={() => void approveRequest(request._id, request.walletAddress, request.email)}
                      >
                        {isApprovingRequestId === request._id ? "Approving..." : "Approve Request"}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </>
        )}
      </article>
    </section>
  );

  const renderWorkspace = () => (
    <div className="app-shell">
      <section className="workspace-header">
        <div className="workspace-header-copy">
          <span className="eyebrow">Authenticated Workspace</span>
          <h1>Algorand Voting Console</h1>
          <p>Load an existing app, create a new ballot, manage approved voters, and run the election flow from one place.</p>
        </div>
        <div className="workspace-header-meta">
          <div className="status-pill">Signed in as {user?.primaryEmailAddress?.emailAddress ?? "Unknown user"}</div>
          {activeAccount ? (
            <>
              <div className="status-pill">Wallet {formatAddress(activeAccount.address)}</div>
              <button className="secondary-btn" onClick={() => setIsModalOpen(true)}>Switch Wallet</button>
            </>
          ) : (
            <button className="secondary-btn" onClick={() => setIsModalOpen(true)}>Connect Wallet</button>
          )}
        </div>
      </section>
      <section className="toolbar">
        <input value={votingId || ""} onChange={(e) => setVotingId(parseInt(e.target.value) || 0)} placeholder="App ID" />
        <select onChange={(e) => setNetwork(e.target.value as "TESTNET" | "MAINNET")} value={network.toLowerCase()}>
          {Object.entries(NETWORKS).map(([key, value]) => <option key={key.toLowerCase()} value={key.toLowerCase()}>{value.label}</option>)}
        </select>
        <button className="primary-btn" onClick={fetchVoting}>Fetch Voting</button>
      </section>
      <section className="workspace-tabs">
        <button className={currentRoute === ROUTES.WORKSPACE ? "tab-btn active" : "tab-btn"} onClick={() => navigateTo(ROUTES.WORKSPACE)}>Overview</button>
        <button className={currentRoute === ROUTES.CREATE ? "tab-btn active" : "tab-btn"} onClick={() => navigateTo(ROUTES.CREATE)}>Create</button>
        <button className={currentRoute === ROUTES.VOTE ? "tab-btn active" : "tab-btn"} onClick={() => navigateTo(ROUTES.VOTE)}>Vote</button>
        <button className={currentRoute === ROUTES.RESULTS ? "tab-btn active" : "tab-btn"} onClick={() => navigateTo(ROUTES.RESULTS)}>Results</button>
        {canAccessAdminDashboard && <button className={currentRoute === ROUTES.ADMIN ? "tab-btn active" : "tab-btn"} onClick={() => navigateTo(ROUTES.ADMIN)}>Admin</button>}
      </section>
      {currentRoute === ROUTES.WORKSPACE && renderWorkspaceHome()}
      {currentRoute === ROUTES.CREATE && renderCreatePage()}
      {currentRoute === ROUTES.VOTE && renderVotePage()}
      {currentRoute === ROUTES.RESULTS && renderResultsPage()}
      {currentRoute === ROUTES.ADMIN && canAccessAdminDashboard && renderAdminPage()}
    </div>
  );

  return (
    <div className="site-shell">
      <header className="site-navbar">
        <div className="brand-block">
          <span className="brand-mark">V</span>
          <div>
            <p className="brand-name">Votte</p>
            <span className="brand-subtitle">Clerk-authenticated Algorand voting</span>
          </div>
        </div>
        <nav className="main-nav">
          <button className={`nav-link-button ${currentRoute === ROUTES.HOME ? "active" : ""}`} onClick={() => navigateTo(ROUTES.HOME)}>Home</button>
          <button className={`nav-link-button ${currentRoute === ROUTES.HOW_IT_WORKS ? "active" : ""}`} onClick={() => navigateTo(ROUTES.HOW_IT_WORKS)}>How It Works</button>
          <SignedIn><button className={`nav-link-button ${currentRoute.startsWith("/workspace") ? "active" : ""}`} onClick={() => navigateTo(ROUTES.WORKSPACE)}>Workspace</button></SignedIn>
        </nav>
        <div className="nav-actions">
          <SignedOut>
            <SignInButton mode="modal"><button className="secondary-btn">Login</button></SignInButton>
            <SignUpButton mode="modal"><button className="primary-btn">Get Started</button></SignUpButton>
          </SignedOut>
          <SignedIn>
            <button className="secondary-btn" onClick={() => setIsModalOpen(true)}>{activeAccount ? `Wallet ${formatAddress(activeAccount.address)}` : "Connect Wallet"}</button>
            <UserButton afterSignOutUrl="/" />
          </SignedIn>
        </div>
      </header>
      <main className="page-content" id="home">
        <SignedOut>{currentRoute === ROUTES.HOW_IT_WORKS ? renderHowItWorksPage() : renderPublicHome()}</SignedOut>
        <SignedIn>
          {currentRoute === ROUTES.HOME
            ? renderPublicHome()
            : currentRoute === ROUTES.HOW_IT_WORKS
              ? renderHowItWorksPage()
              : renderWorkspace()}
        </SignedIn>
      </main>
      <footer className="site-footer">
        <div className="footer-brand">
          <p className="footer-title">Votte</p>
          <p>College voting with Clerk auth, Algorand wallets, and creator-managed approval flows.</p>
        </div>
        <div className="footer-links">
          <a href="mailto:support@votte.app">Contact Us</a>
          <a href="#home">About</a>
          <a href="mailto:help@votte.app">Help Center</a>
          <a href="mailto:security@votte.app">Security</a>
        </div>
      </footer>
      <ConnectWalletModal wallets={wallets} isOpen={isModalOpen} onClose={() => setIsModalOpen(false)} />
    </div>
  );
};

export default App;
