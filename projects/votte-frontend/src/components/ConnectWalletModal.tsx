import React from "react";
import "../styles/ConnectWalletModal.css";
import { Wallet, useWallet } from "@txnlab/use-wallet-react";

const ConnectWalletModal = ({ wallets, isOpen, onClose }: { wallets: Wallet[]; isOpen: boolean; onClose: () => void }) => {
  if (!isOpen) return null;
  const { activeAccount } = useWallet();

  const handleWalletClick = async (wallet: Wallet) => {
    if (wallet.isConnected) {
      wallet.setActive();
      if (wallet.activeAccount?.address) {
        wallet.setActiveAccount(wallet.activeAccount.address);
      }
      onClose();
    } else {
      try {
        const accounts = await wallet.connect();

        wallet.setActive();
        if (accounts.length === 1 && accounts[0]?.address) {
          wallet.setActiveAccount(accounts[0].address);
          onClose();
          return;
        }

        if (wallet.activeAccount?.address) {
          wallet.setActiveAccount(wallet.activeAccount.address);
        }
      } catch (e) {
        console.log(e);
      }
    }
  };

  const handleAccountSelect = (wallet: Wallet, address: string) => {
    wallet.setActive();
    wallet.setActiveAccount(address);
    onClose();
  };

  const disconnectWallets = async () => {
    await Promise.all(
      wallets.map(async (wallet) => {
        if (wallet.isConnected) {
          await wallet.disconnect();
        }
      }),
    );
    onClose();
  };

  return (
    <div className="overlay" onClick={onClose}>
      <div className="modal-container" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <span>Connect to a wallet</span>
          <span className="close-button" onClick={onClose}>
            &times;
          </span>
        </div>

        {wallets.map((wallet) => (
          <div key={wallet.id}>
            <div
              onClick={() => {
                void handleWalletClick(wallet);
              }}
              className={`wallet-option ${wallet.activeAccount ? "connected" : null}`}
            >
              <span>
                {wallet.metadata.name}{" "}
                {wallet.activeAccount && `[${wallet.activeAccount.address.slice(0, 3)}...${wallet.activeAccount.address.slice(-3)}]`}{" "}
                {wallet.isActive && `(active)`}
              </span>
              <img src={wallet.metadata.icon} alt={`${wallet.metadata.name} Icon`} className="wallet-icon" />
            </div>

            {wallet.isConnected && wallet.accounts.length > 0 && (
              <div className="wallet-account-list">
                {wallet.accounts.map((account) => (
                  <div
                    key={account.address}
                    onClick={() => handleAccountSelect(wallet, account.address)}
                    className={`wallet-option ${wallet.activeAccount?.address === account.address ? "connected" : ""}`}
                    style={{ marginLeft: "12px" }}
                  >
                    <span className="wallet-account-text">
                      Use {account.address}
                      {wallet.activeAccount?.address === account.address ? " (selected)" : ""}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        ))}

        {activeAccount && (
          <div
            onClick={(e) => {
              void disconnectWallets();
            }}
            className={`wallet-option ${activeAccount ? "connected" : null}`}
          >
            <span>Disconnect {activeAccount && `[${`${activeAccount.address.slice(0, 3)}...${activeAccount.address.slice(-3)}`}]`}</span>
          </div>
        )}
        {activeAccount && (
          <div className="modal-footer">
            <span>Active wallet: </span>
            <span className="active-wallet-text">{activeAccount.address}</span>
          </div>
        )}
        <div className="modal-footer">
          <span>New to Algorand? </span>
          <a href="https://algorand.co/wallets" target="_blank" rel="noopener noreferrer">
            Learn more about wallets
          </a>
        </div>
      </div>
    </div>
  );
};

export default ConnectWalletModal;
