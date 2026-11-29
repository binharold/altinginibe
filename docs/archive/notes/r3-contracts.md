# Contract decisions for integration

- Close rounds in order without token calls. Release each fixed recipient's credit in an independent permissionless transaction, including retries after completion.
- Store collections per round. A fully funded successor waits behind its predecessor and closes during bounded cursor advancement.
- Freeze the 2–30 member roster, order and explicit home-timezone deadlines after unanimous versioned consent; withdrawing a pending request cannot invalidate member consent.
- Fix one token per immutable factory, verify registry membership and vault class for every invite, and read deployment addresses from CircleCreated.
- Exempt each recipient from their own round. Active exits take effect after the latest scheduled opening, preserve past debts and forfeit the future slot without refunds.
- Keep invite secrets off-chain, restrict configuration to the organizer and use user-signed calls with sponsor-only paymasters. Signer mode remains TO VERIFY.
- Route exit-forfeiture legal review and exact-amount leave disclosure to the legal and UI owners. Real USDC issuer controls, protocol limits and failed inner-call handling remain TO VERIFY.
