# Legal & Regulatory Questions for Counsel

> **Purpose:** Structured briefing and questions for qualified legal counsel in each target corridor.
> **Important:** This document **does not assert legal conclusions**. It describes the planned software architecture and poses specific regulatory, tax, Sharia, and privacy questions that must be answered by licensed local counsel before mainnet launch or marketing in any jurisdiction.
> **Last updated:** `2026-11-28`.

---

## 1. Product Factual Baseline (For Counsel)

To evaluate regulatory perimeter accurately, counsel should assume the following fixed architectural properties:

1. **Non-Custodial Smart Contracts:** The software publisher never holds, controls, pools, or has access to user funds. There are no admin keys, backdoors, upgradeable drain functions, or emergency withdrawal powers. Each savings circle deploys an immutable vault contract on Starknet controlled solely by the circle organizer's account and deterministic contract rules.
2. **Invite-Only Closed Groups:** There is no public directory, discovery feed, search, or stranger matching. Circles are formed privately via invite links shared off-platform (e.g., WhatsApp, Telegram, SMS).
3. **Fixed Payout Order (No Lottery, No Bidding):** The group agrees on the full payout order before the circle starts. There is no random draw/lottery and no auction/bidding to receive the pot early.
4. **Zero Interest / Zero Yield:** Funds sit idle in the vault contract until the period closes and the pot transfers automatically to the scheduled recipient. There is no lending, staking, DeFi yield, interest, or convertible reward points.
5. **Asset:** USDC (a USD-referenced fiat-backed stablecoin) on Starknet (mock test token only during testnet MVP). Fiat on/off-ramping is performed externally by third-party regulated providers or exchanges, not by us.
6. **Fee Model:** No percentage take-rate on the pot. The planned monetization is a **flat software/SaaS fee** (set to **$0 / free during MVP**).
7. **Onboarding & Gas Sponsorship:** Users authenticate via email/passkey (smart account via Starkzap SDK) and transactions may be gas-sponsored via a third-party paymaster (AVNU or Cartridge).

---

## 2. Cross-Cutting Questions (Applicable Across All Corridors)

1. **Software Provider vs. Financial Intermediary:** Does publishing open-source smart contracts and hosting a non-custodial web/PWA frontend constitute a regulated financial activity if the operator never takes custody, never pools funds on its balance sheet, and cannot redirect transfers?
2. **Impact of the Flat Software Fee:** Does charging a flat software fee (e.g., a fixed fee per circle or per month, as opposed to a percentage of funds moved) change the licensing analysis under money transmission, payment services, e-money, or VASP statutes? Does keeping the fee at $0 during MVP create any safe harbor or exemption?
3. **Gas Sponsorship (Paymaster):** Does sponsoring blockchain network fees (gas) on behalf of users via a third-party paymaster constitute "facilitating" or "arranging" a transfer of value or virtual assets in a way that pulls the frontend operator inside the regulatory perimeter?
4. **Organizer Legal Exposure:** Because the organizer's account deploys and administers the circle's vault parameters (within immutable contract rules), could a private organizer of a family/friends circle be deemed an unlicensed financial intermediary or deposit-taker in any corridor? What disclosures or Terms of Service limitations are required?
5. **Cross-Border Circles:** If a single private circle includes members residing in two different corridors (e.g., UK diaspora and Pakistan or Philippines relatives), which jurisdiction's laws govern the software provider and the circle? Should MVP restrict circles to single-corridor residency or allow cross-border invites?
6. **Third-Party Ramp Deep-Linking:** Does linking to or embedding a third-party fiat on/off-ramp widget (e.g., Due, Ramp Network, Alchemy Pay) trigger introducer, broker, or financial promotion obligations for our frontend?

---

## 3. Corridor-Specific Questions

### 3.1 United Kingdom (`UK`)

1. **Core Financial Licensing:** Under the Payment Services Regulations 2017 (PSRs), Electronic Money Regulations 2011 (EMRs), and Financial Services and Markets Act 2000 (FSMA), does a non-custodial ROSCA software tool trigger:
   - Money remittance / payment services authorization?
   - Deposit-taking (FSMA Regulated Activities Order Art. 5)?
   - Operating a Collective Investment Scheme (FSMA s.235) — noting there is no yield, profit, or pooled investment management?
   - Lottery or gambling regulation under the Gambling Act 2005 — noting the payout order is fixed upfront with no chance or bidding?
2. **FCA Cryptoasset Regime & Technical Services Exclusion:** Under the UK **Financial Services and Markets Act 2000 (Cryptoassets) Regulations 2026** and FCA **PERG 18** perimeter guidance (gateway opened September 2026; full regime go-live October 2027), does our non-custodial UI qualify for the technical services / software provider exclusion, or could hosting the frontend be classified as "arranging" or "safeguarding"?
3. **FCA Financial Promotions Regime (FSMA s.21) & MLRs:**
   - Does offering or describing a USDC savings-circle app to UK users constitute a regulated "financial promotion" of a qualifying cryptoasset (USDC)?
   - Even if invite-only, do WhatsApp/SMS invite links generated by our app or our public landing page require approval by an FCA-authorized s.21 approver, mandatory risk warnings, and cooling-off periods?
   - Does the operator need FCA registration under the Money Laundering Regulations 2017 (MLRs)?
4. **Stablecoin Rules:** How do the UK's Qualifying Stablecoin rules affect a third-party software interface that uses foreign-issued USDC (Circle) without issuing or backing the stablecoin itself?
5. **KYC/AML & Travel Rule:** Are there any KYC, AML, or UK Travel Rule obligations on a non-custodial software provider for an invite-only circle, or do those obligations sit solely with the third-party fiat on/off-ramps?
6. **Consumer Protection & Marketing:** What Consumer Duty or ASA/CMA marketing restrictions apply to describing a "savings circle" (e.g., avoiding the regulated term "savings account" or implying FSCS deposit protection)?
7. **Tax Treatment (HMRC):** For UK-resident members, is contributing USDC to a ROSCA vault and later receiving the pooled USDC pot treated as a taxable disposal for Capital Gains Tax (CGT) purposes (e.g., GBP/USD FX gain/loss on USDC), or as a non-taxable loan/repayment arrangement?
8. **Data Protection (UK GDPR & DPA 2018):** What lawful basis, data minimization, and international transfer safeguards apply to storing email addresses, passkey credentials, circle membership metadata, and wallet addresses (noting on-chain addresses are pseudonymous and immutable)?
9. **Flat Software Fee:** Does introducing a flat GBP/USDC software fee alter our VAT treatment or push the product inside the FCA regulated perimeter?

---

### 3.2 Pakistan (`PK`)

1. **Non-Custodial ROSCA (*Kameti*) Licensing:** Informal rotating savings committees (*kameti* / *BC*) are culturally widespread in Pakistan. Does providing non-custodial software to coordinate a private *kameti* trigger licensing under banking/deposit-taking laws, prize-scheme/chit-fund prohibitions, or SECP non-banking finance company (NBFC) rules — given there is no lottery, no bidding, and no custody?
2. **Virtual Assets Act, 2026 & PVARA:** Under Pakistan's **Virtual Assets Act, 2026** (Act XIII of 2026) and the **Pakistan Virtual Assets Regulatory Authority (PVARA)** framework:
   - Does a foreign-hosted, non-custodial smart-contract frontend fall within the extraterritorial definition of a Virtual Asset Service Provider (VASP) requiring a PVARA license or No Objection Certificate (NOC)?
   - Given the severe statutory criminal penalties for unlicensed operation or unauthorized promotion under the Act, what geofencing, disclaimers, or licensing steps are mandatory before any Pakistani resident can access the app?
3. **SBP & SECP Rules / Stablecoins:** How do State Bank of Pakistan (SBP) foreign-exchange controls (Foreign Exchange Regulation Act, 1947) and SBP banking circulars (e.g., Circular Letter No. 10 of 2026 for PVARA-licensed VASPs) treat Pakistani residents contributing or receiving USD-pegged stablecoins (USDC) in a peer-to-peer circle?
4. **KYC/AML Expectations:** Does an invite-only, non-custodial app face any registration or reporting obligations with Pakistan's Financial Monitoring Unit (FMU) under the Anti-Money Laundering Act, 2010?
5. **Consumer Protection & Marketing:** What restrictions govern advertising or viral invite links in Pakistan under PVARA promotion rules and provincial consumer protection laws?
6. **Tax Treatment (FBR):** How does the Federal Board of Revenue (FBR) treat receipt of a *kameti* pot denominated in USDC (income tax, capital gains on virtual assets, or foreign-exchange gain)?
7. **Sharia Compliance:**
   - Under Pakistani Islamic jurisprudence and the **PVARA Shariah Advisory Committee** mandate, is a fixed-order, zero-interest, zero-bidding USDC *kameti* permissible (analogous to mutual *qard hasan* / interest-free loans)?
   - Does charging a **flat software fee** (*ujrah* for technology services, independent of pot size or duration) remain Sharia-compliant, whereas a percentage fee would raise *riba* concerns?
   - Does using USDC (backed by US Treasuries/cash reserves held by Circle) raise any Sharia permissibility issues for Pakistani users?
8. **Data Protection:** What obligations apply under Pakistan's Personal Data Protection framework (current enacted/pending legislation and data localization rules) for email/passkey and wallet metadata?

---

### 3.3 Gulf Cooperation Council (`AE`, `SA`, `QA`, `KW`, `BH`, `OM`)

#### Shared GCC Questions (Sharia, ROSCA / *Jamiya*, Tax, Flat Fee)
1. **ROSCA (*Jamiya* / *Jam'iyyah*) Characterization:** Traditional family/workplace *jamiya* circles are common across the GCC. Does digitizing a *jamiya* via non-custodial smart contracts trigger banking, deposit-taking, collective investment, or anti-gambling laws in any GCC state?
2. **Sharia Compliance:** Across GCC Sharia boards (AAOIFI standards and national scholars), is a fixed-order, zero-interest, zero-auction *jamiya* in USDC permissible as reciprocal *qard hasan*? Does a flat software fee (*ujrah*) preserve Sharia compliance? Are there concerns with USDC's underlying reserve yield even though our protocol pays zero yield?
3. **Tax / Zakat:** Do members receiving a pot face any personal income tax (generally 0% in GCC, confirm exceptions) or VAT/Zakat reporting implications? Does a flat software fee trigger GCC VAT registration for a foreign SaaS supplier?

#### United Arab Emirates (`AE`)
1. **CBUAE Payment Token Services Regulation (PTSR, Circular No. 2/2024):** Under the PTSR, Foreign Payment Tokens (such as USD-denominated USDC) cannot be used as a general means of payment for goods/services on the UAE mainland (only AED payment tokens may be used for domestic payments, while foreign tokens are restricted to virtual asset trading). Does using USDC inside a private peer-to-peer savings circle violate the PTSR, or require CBUAE registration?
2. **VARA (Dubai), ADGM (FSRA), and DIFC (DFSA):** Does a non-custodial software provider accessible to UAE residents trigger VASP licensing or marketing restrictions under Dubai's VARA (including VARA Marketing Regulations), ADGM FSRA, or DIFC DFSA?
3. **KYC/AML & Data Protection:** What AML/CFT expectations apply to non-custodial software, and what compliance steps are required under the **UAE Personal Data Protection Law (Federal Decree-Law No. 45 of 2021)** (and DIFC/ADGM data protection laws if applicable)?

#### Saudi Arabia (`SA`)
1. **SAMA & CMA Perimeter:** Given that SAMA and CMA do not currently license retail VASPs and maintain active public warnings against virtual asset trading, does making a non-custodial USDC savings-circle app accessible in Saudi Arabia violate the Law of Payments and Payment Services (LPPS), Banking Control Law, or Capital Market Law?
2. **Marketing & Consumer Protection:** Are social/WhatsApp invite links or online promotions for a crypto-denominated *jamiya* prohibited in Saudi Arabia?
3. **Data Protection:** What cross-border transfer and consent requirements apply under the **Saudi Personal Data Protection Law (PDPL)**?

#### Qatar (`QA`)
1. **QCB & QFCRA Prohibitions:** Given historical QCB/QFCRA bans on virtual asset services and the explicit exclusion of cryptocurrencies and stablecoins ("Excluded Tokens") from the QFC Digital Assets Framework (2024), should Qatar be **geo-blocked** until regulatory clarity exists, or can passive non-custodial software be accessed without breaching QCB rules?
2. **Data Protection:** What requirements apply under **Qatar's Personal Data Privacy Protection Law (Law No. 13 of 2016)**?

#### Kuwait (`KW`)
1. **CBK & CMA Absolute Prohibition:** Given the joint directives by the Central Bank of Kuwait (CBK), Capital Markets Authority (CMA), and MOCI imposing a broad prohibition on virtual asset payments, investments, and VASP activities, should Kuwait be **geo-blocked** for MVP, or is non-custodial software exempt?

#### Bahrain (`BH`)
1. **CBB Crypto-Asset Module (Rulebook Vol. 6):** Does a non-custodial ROSCA frontend fall outside the CBB Crypto-Asset Service Provider (CASP) licensing categories (Categories 1–4), or would it require CBB authorization or sandbox entry?
2. **Stablecoin & Travel Rule Directives:** How do CBB's stablecoin directives and FATF Travel Rule rules apply to non-custodial wallets interacting with our contracts?
3. **Data Protection:** What obligations apply under **Bahrain's Personal Data Protection Law (Law No. 30 of 2018)**?

#### Oman (`OM`)
1. **CBO & FSA (formerly CMA) Virtual Assets Framework:** Does a non-custodial USDC ROSCA frontend require licensing under Oman's Virtual Assets Regulatory Framework or Central Bank of Oman payment regulations?
2. **Data Protection:** What consent and transfer rules apply under **Oman's Personal Data Protection Law (Royal Decree 6/2022)**?

---

### 3.4 Philippines (`PH`)

1. **Non-Custodial ROSCA (*Paluwagan*) Licensing:** Informal rotating savings groups (*paluwagan*) are widespread in the Philippines. Does non-custodial software coordinating a private *paluwagan* trigger:
   - Money service business / remittance / e-money licensing under Bangko Sentral ng Pilipinas (BSP) rules?
   - Deposit-taking under the General Banking Law?
   - Investment contract / security offering under the Securities Regulation Code (SRC) — noting zero yield, fixed order, and no profit expectation?
   - Anti-gambling laws — noting no lottery or chance?
2. **BSP VASP Rules (Circular No. 1108) & Moratorium:** Given the BSP's ongoing moratorium on new VASP licenses, does a non-custodial smart-contract frontend sit outside Circular No. 1108 (which targets fiat↔VA exchange, VA transfer intermediation, and custody)?
3. **SEC CASP Rules (Memorandum Circular Nos. 04 & 05, Series of 2025):** Under the Philippine SEC's 2025 CASP rules (requiring domestic incorporation, PHP 100M minimum paid-up capital, and 30-day PhiliFINNO disclosure filings for public offerings/marketing):
   - Could hosting a non-custodial ROSCA UI or allowing Filipino users to create invite-only circles in USDC be deemed operating an unregistered CASP or conducting an unauthorized public offering?
   - What geofencing, terms, or marketing restrictions are needed to avoid SEC enforcement / website blocking?
4. **Stablecoin Rules:** How do BSP and SEC treat foreign-issued USD stablecoins (USDC) used in peer-to-peer savings circles rather than commercial payments?
5. **KYC/AML & Travel Rule:** Do Anti-Money Laundering Council (AMLC) rules or the BSP Travel Rule (PHP 50,000 threshold) apply to a non-custodial software provider, or only to regulated VASPs/exchanges used to on/off-ramp?
6. **Consumer Protection & Marketing:** What obligations apply under the **Financial Products and Services Consumer Protection Act (FCPA, RA 11765)** and SEC marketing restrictions?
7. **Tax Treatment (BIR):** How does the Bureau of Internal Revenue (BIR) treat USDC contributions and pot receipts in a *paluwagan* (income tax, capital gains, or foreign-exchange gain)?
8. **Data Protection:** What registration, Data Protection Officer (DPO), and consent obligations apply under the **Data Privacy Act of 2012 (RA 10173)** and National Privacy Commission (NPC) rules?
9. **Flat Software Fee:** Does charging a flat software fee trigger Philippine VAT on digital services (non-resident digital service provider rules) or reclassify the platform as a regulated financial intermediary?

---

## 4. Why We Block `IN`, `GH`, `ZA` (Placeholder)

The application includes a **configurable country blocklist** enforced at the access layer. By default, **India (`IN`)**, **Ghana (`GH`)**, and **South Africa (`ZA`)** are blocked.

The specific legal and regulatory rationale for maintaining or updating these blocks—and whether additional jurisdictions (such as `QA` or `KW`) should be added to the default blocklist prior to mainnet launch—will be confirmed by qualified legal counsel. No legal conclusions are asserted here.
