from algopy import ARC4Contract, UInt64, String, Bytes, LocalState, BoxMap, Txn, Global, op, arc4
from algopy.arc4 import abimethod

class Voting(ARC4Contract):
    title: String
    description: String
    noOfOptions: UInt64
    option1: String
    option2: String
    option3: String
    option4: String
    option1Votes: UInt64
    option2Votes: UInt64
    option3Votes: UInt64
    option4Votes: UInt64
    startsAt: UInt64
    endsAt: UInt64
    vote_status: UInt64
    approved_applicant_id_hash: LocalState[Bytes]
    voted_option: LocalState[UInt64]
    registered_applicant_id_hashes: BoxMap[Bytes, UInt64]

    def __init__(self) -> None:
        self.title = String("")
        self.description = String("")
        self.noOfOptions = UInt64(0)
        self.option1 = String("")
        self.option2 = String("")
        self.option3 = String("")
        self.option4 = String("")
        self.option1Votes = UInt64(0)
        self.option2Votes = UInt64(0)
        self.option3Votes = UInt64(0)
        self.option4Votes = UInt64(0)
        self.startsAt = UInt64(0)
        self.endsAt = UInt64(0)
        self.vote_status = UInt64(0)
        self.approved_applicant_id_hash = LocalState(Bytes, key="approved_applicant_id_hash")
        self.voted_option = LocalState(UInt64, key="voted_option")
        self.registered_applicant_id_hashes = BoxMap(
            Bytes,
            UInt64,
            key_prefix="registered_applicant_id_hashes",
        )

    @abimethod()
    def create_vote(self,title:String,description:String,noOfOptions:UInt64,option1:String,option2:String,option3:String,option4:String,endsAt:UInt64) -> None:
        assert self.vote_status == 0, "Vote already created"
        assert noOfOptions>=2 and noOfOptions<=4, "Number of options should be between 2 and 4"
        assert Global.latest_timestamp < endsAt, "Invalid end time"
        self.title = title
        self.description = description
        self.noOfOptions = noOfOptions
        self.option1 = option1
        self.option2 = option2
        self.option3 = option3
        self.option4 = option4
        self.option1Votes = UInt64(0)
        self.option2Votes = UInt64(0)
        self.option3Votes = UInt64(0)
        self.option4Votes = UInt64(0)
        self.startsAt = Global.latest_timestamp
        self.endsAt = endsAt
        self.vote_status = UInt64(1)

    @abimethod()
    def register_voter(self, voter: arc4.Address, applicant_id: arc4.String) -> None:
        assert Txn.sender == Global.creator_address, "Only the creator can register voters"

        voter_account = voter.native
        assert voter_account.is_opted_in(Global.current_application_id), "Voter must opt in first"

        applicant_id_hash = op.sha256(applicant_id.native.bytes)
        existing_hash, is_registered = self.approved_applicant_id_hash.maybe(voter_account)

        if is_registered:
            assert existing_hash == applicant_id_hash, "Voter already linked to a different applicant ID"
        else:
            assert applicant_id_hash not in self.registered_applicant_id_hashes, "Applicant ID already assigned"
            self.approved_applicant_id_hash[voter_account] = applicant_id_hash
            self.registered_applicant_id_hashes[applicant_id_hash] = UInt64(1)

    @abimethod()
    def vote(self, option: UInt64, applicant_id: arc4.String) -> None:
        assert Global.latest_timestamp < self.endsAt, "Voting has ended"
        assert Global.latest_timestamp > self.startsAt, "Voting has not started"
        assert option>=1 and option<=self.noOfOptions, "Invalid option"

        approved_hash, is_approved = self.approved_applicant_id_hash.maybe(Txn.sender)
        assert is_approved, "Sender is not approved to vote"
        assert approved_hash == op.sha256(applicant_id.native.bytes), "Applicant ID does not belong to this wallet"

        val,exist = self.voted_option.maybe(Txn.sender)
        assert not exist, "Already voted"
        self.voted_option[Txn.sender] = option
        match option:
            case 1:
                self.option1Votes += 1
            case 2:
                self.option2Votes += 1
            case 3:
                self.option3Votes += 1
            case 4:
                self.option4Votes += 1
            case _:
                op.exit(0)

    @abimethod(allow_actions=['OptIn'])
    def opt_in(self) -> None:
        pass
