# Project Workflows

This document explains the main workflows for the `Votte` project in a clear step-by-step format.

## 1. Roles

There are two main user roles in the project:

- `Admin`
  The admin creates the election, funds the app account, registers approved voters, and manages the voting setup.

- `Voter`
  The voter signs in, connects a wallet through Pera Wallet, opts in once, enters the approved roll number, and votes.

## 2. Authentication Workflow

Authentication is handled using Clerk.

- A user signs in with email.
- The project checks the Clerk role.
- Admin access is only allowed when both conditions are true:
  - the signed-in Clerk user has the `admin` role
  - the connected wallet is the configured admin wallet:
    `6JT4JAWJZSOTYYW3H6YW3YR2E7LK22FZ22HDJN6TYDJ2FBZQCXRFII5Q54`

If either condition fails, the admin panel is hidden.

## 3. Wallet Connection Workflow

Wallet connection is done through Algorand wallet providers, primarily Pera Wallet.

### Steps

1. Click `Connect Wallet` in the app.
2. Choose `Pera`.
3. Scan the connection prompt or approve the request in the Pera Wallet app.
4. Confirm the correct wallet account.
5. The connected wallet address is then used inside the app.

### Important Notes

- If the wrong wallet is selected in Pera, the app may behave differently than expected.
- The admin panel is shown only for the configured admin wallet.
- The voter must use the same wallet that was registered by the admin.

## 4. Admin Workflow

This is the full admin flow.

### Step 1. Sign in as admin

- Log in using the Clerk email that has the `admin` role.
- Connect the admin wallet:
  `6JT4JAWJZSOTYYW3H6YW3YR2E7LK22FZ22HDJN6TYDJ2FBZQCXRFII5Q54`

### Step 2. Create a voting app

1. Open the `Workspace`.
2. Go to `Create`.
3. Enter:
   - election title
   - description
   - options
   - end date and time
4. Click `Create Voting`.

After creation:

- an `App ID` is created
- an `App Account` is also created on Algorand

### Step 3. Fund the app account

The app account must have enough ALGO because:

- box storage increases minimum balance
- voter registration uses app storage

### What admin should do

1. Copy the app account from the app UI.
2. Send Testnet ALGO to the app account.
3. Keep enough balance for voter registration and storage.

## 5. Voter Registration Workflow

Only the admin can register voters.

### Step 1. Collect voter details

For each voter, the admin needs:

- voter wallet address
- roll number

### Step 2. Ensure voter has opted in

Before registration:

- the voter must connect their wallet
- the voter must opt in to the voting app once

If the voter has not opted in, registration will fail.

### Step 3. Register voter

In the admin panel:

1. Enter voter wallet address.
2. Enter the roll number.
3. Click `Register Voter`.

There is also support for bulk registration using:

```text
wallet_address,roll_number
wallet_address,roll_number
```

## 6. Voter Workflow

This is the voter-side flow.

### Step 1. Sign in

- The voter signs in with email using Clerk.

### Step 2. Connect wallet

1. Click `Connect Wallet`.
2. Choose `Pera`.
3. Scan/approve the request in Pera Wallet.
4. Make sure the correct wallet account is selected.

### Step 3. Fetch the election

1. Enter the `App ID`.
2. Click `Fetch Voting`.

### Step 4. Opt in

1. Go to the voting page.
2. Click `Opt In Connected Wallet`.

This is a one-time blockchain enrollment step.

### Step 5. Vote

1. Enter the approved roll number.
2. Select one of the voting options.
3. Click `Vote`.

The contract verifies:

- the wallet is approved
- the entered roll number matches that wallet
- the wallet has not already voted

## 7. How It Works Page Workflow

The frontend now includes a dedicated `How It Works` page.

It explains the process in four steps:

1. Admin signs in and creates the election
2. Admin registers approved voter wallets
3. Voter connects wallet through Pera and opts in
4. Voter enters roll number and casts the ballot

This page is separate from the home page so users can understand the process clearly.

## 8. Navigation Workflow

Main public navigation:

- `Home`
- `How It Works`
- `Workspace`

Workspace navigation:

- `Overview`
- `Create`
- `Vote`
- `Admin` (only visible for the valid admin user + admin wallet)

## 9. Contract Validation Workflow

The smart contract enforces the following:

- only registered wallets can vote
- each roll number is tied to one wallet
- duplicate roll numbers are blocked
- a wallet can only vote once
- registration is creator-only

This prevents:

- fake voting
- duplicate voting
- sharing roll numbers between wallets

## 10. Common Errors and Meaning

### Wallet must opt in before registration

Meaning:

- the voter wallet has not completed opt-in yet

Fix:

- connect voter wallet
- fetch the app
- click `Opt In Connected Wallet`

### Balance below minimum

Meaning:

- either the voter wallet or the app account does not have enough ALGO

Fix:

- fund the wallet/app account with Testnet ALGO

### Missing signatures

Meaning:

- wallet signing was not completed in Pera Wallet

Fix:

- reconnect wallet
- approve the request properly in Pera

### Admin dashboard not visible

Meaning:

- either the Clerk user is not admin
- or the connected wallet is not the configured admin wallet

Fix:

- log in with admin email
- connect wallet `6JT4JAWJZSOTYYW3H6YW3YR2E7LK22FZ22HDJN6TYDJ2FBZQCXRFII5Q54`

## 11. Testing Workflow

Recommended local testing sequence:

1. Login as admin.
2. Connect admin wallet.
3. Create voting app.
4. Fund app account.
5. Login/connect as voter.
6. Fetch app.
7. Opt in voter wallet.
8. Switch back to admin.
9. Register voter wallet + roll number.
10. Switch back to voter.
11. Enter roll number and vote.

## 12. Suggested Demo Flow

For a clean demo:

1. Open the home page.
2. Show `How It Works`.
3. Login as admin.
4. Create an election.
5. Show funding/app account info.
6. Register one voter.
7. Switch to voter flow.
8. Connect Pera wallet.
9. Opt in.
10. Cast a vote.
11. Refresh and show updated results.

