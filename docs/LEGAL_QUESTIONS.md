# Legal & Regulatory Questions for Counsel

> **Purpose:** Structured briefing and questions for qualified legal counsel in each target corridor (`UK`, `PK`, `GCC`, `PH`).
> **Important:** This document **does not state legal conclusions or legal advice**. Every regulatory, licensing, credit, Sharia, tax, marketing, and data-protection point below is posed strictly as a question for licensed local counsel to answer before mainnet launch or marketing in any jurisdiction.
> **Last updated:** `2026-11-29`.

---

## 1. Product Factual Baseline (For Counsel)

To evaluate the regulatory perimeter accurately, counsel should assume the following fixed architectural properties:

1. **Non-Custodial Smart Contracts:** The software publisher never holds, controls, pools, or has access to user funds. There are no admin keys, backdoors, upgradeable drain functions, or emergency withdrawal powers. Each savings circle deploys an immutable vault contract on Starknet controlled solely by the circle organizer's account and deterministic contract rules.
2. **Invite-Only Closed Groups:** There is no public directory, discovery feed, search, or stranger matching. Circles are formed privately via invite links shared off-platform (e.g., WhatsApp, Telegram, SMS).
3. **Fixed Payout Order (No Lottery, No Bidding):** The group agrees on the full payout order before the circle starts. There is no random draw/lottery and no auction/bidding to receive the pot early.
4. **Zero Interest / Zero Yield:** Funds sit idle in the vault contract until the period closes and the pot transfers automatically to the scheduled recipient. There is no lending, staking, DeFi yield, interest, or convertible reward points.
5. **Asset:** USDC (a USD-referenced fiat-backed stablecoin) on Starknet (mock test token only during testnet MVP). Fiat on/off-ramping is performed externally by third-party providers or exchanges, not by us.
6. **Fee Model:** No percentage take-rate on the pot. The planned monetization is a **flat software/SaaS fee** (set to **$0 / free during MVP**).
7. **Onboarding & Gas Sponsorship:** Users authenticate via email/passkey (smart account via Starkzap SDK) and transactions may be gas-sponsored via a third-party paymaster (AVNU or Cartridge).

---

## 2. Cross-Cutting Questions (Applicable Across All Corridors)

1. **Software Provider vs. Financial Intermediary:** Does publishing open-source smart contracts and hosting a non-custodial web/PWA frontend constitute a regulated financial activity if the operator never takes custody, never pools funds on its balance sheet, and cannot redirect transfers?
2. **Flat Software Fee vs. Percentage Fee:** Under money transmission, payment services, e-money, consumer credit, and VASP statutes, is a **flat software fee** (e.g., a fixed fee per circle or per month, independent of pot size) treated differently from a percentage fee? Does keeping the fee at $0 during MVP create any exemption or safe harbor?
3. **Consumer Credit Characterization:** Because members who receive an early ROSCA payout obtain pooled funds before completing all of their scheduled contributions, could a ROSCA be characterized as an extension of credit or a consumer credit arrangement under local law, even with zero interest and zero fee on the payout?
4. **Organizer Legal Exposure & KYC/AML:** Because the organizer's account deploys and administers a circle's vault parameters (within immutable contract rules), could a private organizer of a family/friends circle be subject to licensing or KYC/AML obligations? What disclosures, user caps, or Terms of Service limitations are needed?
5. **Gas Sponsorship (Paymaster) & Service-Fee Classification:** Does sponsoring blockchain network fees (gas) on behalf of users via a third-party paymaster (e.g., AVNU or Cartridge) constitute "facilitating" or "arranging" a transfer of value or virtual assets, and could operator-paid gas sponsorship be characterized as an indirect service fee or consideration?
6. **Account-Level Custody (Email-Login Key Providers):** If the app offers an email-login wallet provider (such as Privy) whose enclave infrastructure holds encrypted key shares or can recover user keys—as opposed to a device-held passkey (Cartridge Controller WebAuthn)—does that create account-level custody or safeguarding exposure for the app operator even though the circle vault contract itself is non-custodial?
7. **Forfeiture on Exit (No Refund After Start):** Under consumer protection, unfair contract terms, unjust enrichment, or ROSCA/cooperative rules, is it enforceable and compliant for an immutable vault contract to enforce a rule where a member who exits after the circle starts forfeits their future payout slot and receives no refund of prior contributions?
8. **Operator-Run Permissionless Keeper:** If the software operator runs an automated keeper bot that calls the permissionless `settle_round` / `release_payout` functions (which any address can call and which grants the keeper no special rights, no fee, and no ability to alter recipients or amounts), does operating that keeper trigger payment-execution, money-transmission, or VASP obligations?
9. **Cross-Border & Diaspora Circles:** If a single private circle includes members residing in two different corridors (e.g., UK diaspora and Pakistan or Philippines relatives), which jurisdiction's laws govern the software provider, the organizer, and the circle? Should MVP restrict circles to single-corridor residency or allow cross-border invites?
10. **Third-Party Ramp Deep-Linking:** Does linking to or embedding a third-party fiat on/off-ramp widget (e.g., Due, Ramp Network) trigger introducer, broker, or financial promotion obligations for our frontend?
11. **Frozen Pots Under Issuer Controls:** The USDC issuer can blocklist addresses and pause transfers. If a member's address is blocklisted, their unreleased payout stays in the vault permanently, because the contract has no redirect, admin or rescue path by design (a redirect could help evade a sanction). If the vault address itself is blocklisted, every unreleased pot and future contribution is frozen. Who is the legal owner of a frozen pot, what must we disclose before a member joins, and does the absence of a redirect create any obligation for the software provider or the organizer?
12. **Automatic Arrears Netting:** When a member who skipped earlier rounds receives their pot, the contract automatically takes one contribution per unpaid earlier round from that pot and credits it to those rounds' recipients (no interest, no fee, no third party). Is this automatic set-off of a member's own missed contributions treated as debt collection, a penalty clause or a credit feature in the target corridors?

---

## 3. Corridor-Specific Questions

### 3.1 United Kingdom (`UK`)

1. **Money Transmission, E-Money & Core Financial Licensing:** Under the Payment Services Regulations 2017 (PSRs), Electronic Money Regulations 2011 (EMRs), and Financial Services and Markets Act 2000 (FSMA), do money transmission or e-money rules apply to a non-custodial ROSCA software app? Could the app trigger:
   - Money remittance or payment services authorization?
   - E-money issuance or safeguarding rules?
   - Deposit-taking (FSMA Regulated Activities Order) or operating a Collective Investment Scheme (FSMA s.235), given there is no yield, profit, or pooled investment management?
   - Lottery or gambling regulation under the Gambling Act 2005, given the payout order is fixed upfront with no chance or bidding?
2. **Flat Software Fee vs. Percentage Fee:** Is charging a flat GBP/USDC software fee treated differently from a percentage fee under the PSRs, EMRs, FSMA, FCA cryptoasset perimeter rules, and UK VAT law?
3. **Consumer Credit Law:** Does UK consumer credit law (including the Consumer Credit Act 1974 and FCA CONC rules) apply to a zero-interest ROSCA where early-payout members receive the pot before completing all of their contributions? Could either the software operator or the circle organizer be treated as a credit broker or lender?
4. **FCA Cryptoasset Perimeter:** Under the UK's cryptoasset regulatory regime and FCA perimeter guidance, would a non-custodial UI qualify for a technical services / software provider exclusion, or could hosting the frontend be classified as "arranging" or "safeguarding"? What effective dates and transitional requirements apply?
5. **KYC/AML for Organizers & Platform:** Do UK Money Laundering Regulations 2017 (MLRs) or UK Travel Rule obligations impose any KYC/AML duties on (a) the non-custodial software provider, or (b) private circle organizers who invite friends/family, or do those duties sit solely with third-party fiat on/off-ramps?
6. **Marketing to Diaspora & Financial Promotions (FSMA s.21):**
   - Does marketing a USDC savings-circle app to UK residents—including UK diaspora communities sending or organizing circles with family abroad—constitute a regulated "financial promotion" of a qualifying cryptoasset under FSMA s.21?
   - Do private WhatsApp/SMS invite links generated by users or our public landing page require approval by an FCA-authorized s.21 approver, risk warnings, or cooling-off periods?
   - What ASA/CMA or Consumer Duty rules govern terminology (e.g., using "savings circle" vs. "savings account")?
7. **Stablecoin & Tax Treatment (HMRC):** How do UK stablecoin rules apply to a non-custodial frontend that references foreign-issued USDC without issuing it? For UK-resident members, how does HMRC treat contributing USDC to a ROSCA vault and receiving the pot (e.g., Capital Gains Tax disposal / FX gain or loss vs. non-taxable repayment)?
8. **Data Protection (UK GDPR & DPA 2018):** What lawful basis, data minimization, retention, and international transfer safeguards apply to storing email addresses, passkey credentials, circle membership metadata, and immutable on-chain wallet addresses?
9. **Account-Level Custody (Email-Login Provider):** Under FCA cryptoasset safeguarding/custody rules and FSMA, would integrating an email-login wallet provider that holds encrypted key shares or can recover user keys (rather than strictly device-held passkeys) cause the frontend operator to be treated as safeguarding or administering cryptoassets?
10. **Forfeiture on Exit:** Under the UK Consumer Rights Act 2015 (unfair contract terms) and FCA Consumer Duty principles, could a smart-contract rule under which a member who leaves after the circle starts forfeits their future payout slot and receives no refund be challenged as an unfair or penalty term, and what upfront disclosures are required?
11. **Operator-Run Permissionless Keeper:** Under the PSRs 2017 and FSMA, would running a permissionless operator keeper bot that solely triggers scheduled vault payouts (with no admin privileges, no discretion over recipient/amount, and callable by anyone) be viewed as "executing payment transactions" or "arranging"?
12. **Gas Sponsorship as Service Fee:** Under UK PSRs, FSMA, and HMRC VAT rules, does the operator paying network gas fees via a paymaster on behalf of UK users count as a service fee, consideration, or regulated payment facilitation?

---

### 3.2 Pakistan (`PK`)

1. **Money Transmission, E-Money & ROSCA (*Kameti*) Licensing:** Do Pakistan's money transmission, payment systems, Electronic Money Institution (EMI), banking/deposit-taking, or SECP non-banking finance company (NBFC) rules apply to a non-custodial software tool coordinating a private *kameti* (with no custody, no lottery, and no bidding)?
2. **Flat Software Fee vs. Percentage Fee:** Under Pakistani financial, VASP, and tax law, is a flat software/SaaS fee treated differently from a percentage fee on the pot?
3. **Consumer Credit Law:** Could Pakistani lending, microfinance, or consumer credit laws apply to a zero-interest *kameti* on the theory that early-payout recipients receive funds before completing all contributions?
4. **Virtual Assets / PVARA & SBP/SECP Perimeter:**
   - Under Pakistan's virtual asset regulatory framework (including the Virtual Assets Act and PVARA rules), would a foreign-hosted, non-custodial smart-contract frontend be classified as a Virtual Asset Service Provider (VASP) requiring a PVARA license or No Objection Certificate (NOC)?
   - What statutory penalties, geofencing obligations, or disclaimers apply before Pakistani residents may access the app?
   - How do State Bank of Pakistan (SBP) foreign-exchange controls (Foreign Exchange Regulation Act, 1947) and banking circulars treat Pakistani residents contributing or receiving USDC in a peer-to-peer circle?
5. **KYC/AML for Organizers & Platform:** Do Pakistan's Anti-Money Laundering Act, 2010 and Financial Monitoring Unit (FMU) reporting rules impose any KYC, AML, or registration obligations on (a) a non-custodial software provider, or (b) private *kameti* organizers?
6. **Sharia Compliance (No Interest):**
   - Under Pakistani Islamic jurisprudence and any applicable PVARA Sharia advisory standards, is a fixed-order, zero-interest, zero-bidding USDC *kameti* permissible (e.g., as mutual *qard hasan*)?
   - How do Sharia scholars distinguish a **flat software fee** (*ujrah* for technology services, independent of pot size or duration) from a percentage fee?
   - Does using USDC (given its issuer's underlying reserve composition) raise any Sharia permissibility concerns even though our protocol pays zero interest and zero yield?
7. **Marketing to Diaspora & Domestic Users:** What restrictions govern marketing a *kameti* app to (a) overseas Pakistani diaspora communities who may invite relatives in Pakistan, and (b) residents inside Pakistan via social media or WhatsApp/SMS invite links?
8. **Tax Treatment (FBR) & Data Protection:** How does the Federal Board of Revenue (FBR) treat USDC contributions and *kameti* pot receipts? What obligations (including consent and data localization, if any) apply under Pakistan's personal data protection framework for email, passkey, and wallet metadata?
9. **Account-Level Custody (Email-Login Provider):** Under Pakistan's virtual asset framework (PVARA / Virtual Assets Act) and SBP rules, would using an email-login wallet provider that holds or can recover user keys bring the software operator within custodial VASP licensing even though the *kameti* vault contract is non-custodial?
10. **Forfeiture on Exit:** Under the Pakistan Contract Act, 1872 (including penalty/forfeiture principles under s.74), consumer protection laws, and Islamic jurisprudence (*fiqh*), is a rule where a member who exits a *kameti* after it starts forfeits their future slot with no refund permissible and enforceable, or does it raise Sharia/legal concerns?
11. **Operator-Run Permissionless Keeper:** Under PVARA and SBP payment system rules, does running an automated keeper that only triggers a permissionless payout function (with no special rights or custody) constitute operating a payment rail or executing virtual asset transfers on behalf of users?
12. **Gas Sponsorship as Service Fee:** Under Pakistani VASP, tax (FBR), and Sharia frameworks, does operator-paid gas sponsorship via a paymaster count as a service fee, hidden charge, or regulated financial facilitation?

---

### 3.3 Gulf Cooperation Council (`AE`, `SA`, `QA`, `KW`, `BH`, `OM`)

#### Shared GCC Questions
1. **Money Transmission, E-Money & ROSCA (*Jamiya* / *Jam'iyyah*) Licensing:** Across each GCC state, do money transmission, payment service provider, e-money, banking/deposit-taking, or collective investment rules apply to a non-custodial software tool coordinating a private *jamiya* (no custody, no lottery, no bidding, no yield)?
2. **Flat Software Fee vs. Percentage Fee:** Does charging a flat software fee (rather than a percentage of the pot) change the licensing, payment-service, or VAT classification in any GCC jurisdiction?
3. **Consumer Credit Law:** In any GCC state, could consumer credit, personal lending, or finance-company regulations apply to a zero-interest *jamiya* because early recipients receive the pooled pot before finishing their contributions?
4. **KYC/AML for Organizers & Platform:** Could private *jamiya* organizers (or the non-custodial software provider) face KYC/AML registration, reporting, or Travel Rule obligations in any GCC jurisdiction?
5. **Sharia Compliance (No Interest):** Under AAOIFI standards and national Sharia boards across the GCC, is a fixed-order, zero-interest, zero-auction *jamiya* denominated in USDC permissible as reciprocal *qard hasan*? Is a flat software fee (*ujrah*) treated differently from a percentage fee under Sharia? Do USDC's issuer reserves raise any Sharia concerns despite our protocol paying zero yield?
6. **Marketing to Diaspora & Expatriate Communities:** Because GCC corridors include large expatriate/diaspora populations (e.g., South Asian and Filipino workers) who organize savings circles locally and cross-border, what financial-promotion, VASP-marketing, or telecom rules govern marketing the app or sharing invite links to diaspora residents in each GCC state?
7. **Tax / Zakat / VAT:** Are there any personal income tax, Zakat reporting, or non-resident digital-service VAT obligations triggered for members or for the software provider?
8. **Account-Level Custody (Email-Login Provider):** Across GCC virtual asset regimes (including Dubai VARA, ADGM FSRA, DIFC DFSA, Bahrain CBB, Oman FSA, and SAMA/CMA), does integrating an email-login wallet provider that holds or can recover user keys trigger custodial VASP / custody licensing for the frontend operator despite the vault contract being non-custodial?
9. **Forfeiture on Exit:** Under GCC civil codes, consumer protection laws, and AAOIFI / national Sharia standards, is a smart-contract rule whereby a member who exits a *jamiya* after start forfeits their future payout slot and receives no refund legally enforceable and Sharia-compliant?
10. **Operator-Run Permissionless Keeper:** In any GCC jurisdiction, does running an operator keeper bot that only triggers a permissionless payout entrypoint (with no admin privileges, no fee, and no control over funds) constitute regulated payment execution or virtual asset transfer services?
11. **Gas Sponsorship as Service Fee:** Across GCC regulatory, VAT, and Sharia frameworks, does operator-sponsored gas via a paymaster count as a service fee, consideration, or regulated facilitation of virtual asset transfers?

#### Jurisdiction-Specific GCC Questions
- **United Arab Emirates (`AE`):**
  1. How does the CBUAE Payment Token Services Regulation (PTSR) treat Foreign Payment Tokens such as USDC when used inside a private peer-to-peer savings circle rather than as a commercial payment for goods or services? Would CBUAE registration or restrictions apply?
  2. Would a non-custodial frontend accessible to UAE residents trigger licensing or marketing rules under Dubai VARA (including VARA Marketing Regulations), ADGM FSRA, or DIFC DFSA?
  3. What compliance steps are required under the UAE Personal Data Protection Law (Federal Decree-Law No. 45 of 2021) and, if relevant, DIFC/ADGM data protection laws?
- **Saudi Arabia (`SA`):**
  1. How do SAMA and CMA treat access by Saudi residents to a non-custodial USDC savings-circle app under the Law of Payments and Payment Services, Banking Control Law, and Capital Market Law?
  2. Are social/WhatsApp invite links or online promotions for a crypto-denominated *jamiya* restricted in Saudi Arabia?
  3. What consent and cross-border transfer requirements apply under the Saudi Personal Data Protection Law (PDPL)?
- **Qatar (`QA`):**
  1. How do QCB and QFCRA virtual asset restrictions (including the QFC Digital Assets Framework) apply to passive access to a non-custodial USDC savings-circle frontend? Should Qatar be added to our default geo-blocklist prior to mainnet launch?
  2. What obligations apply under Qatar's Personal Data Privacy Protection Law (Law No. 13 of 2016)?
- **Kuwait (`KW`):**
  1. How do CBK, CMA, and MOCI virtual asset directives apply to non-custodial savings-circle software? Should Kuwait be added to our default geo-blocklist prior to mainnet launch?
  2. What data-protection or privacy rules (including CITRA data privacy regulations, if applicable) govern user email/passkey metadata in Kuwait?
- **Bahrain (`BH`):**
  1. Does a non-custodial ROSCA frontend fall outside CBB Crypto-Asset Module (Rulebook Vol. 6) licensing categories, or would it require CBB authorization or sandbox entry?
  2. How do CBB stablecoin and Travel Rule directives apply to non-custodial wallets interacting with our contracts?
  3. What obligations apply under Bahrain's Personal Data Protection Law (Law No. 30 of 2018)?
- **Oman (`OM`):**
  1. Would a non-custodial USDC ROSCA frontend require licensing under Oman's Virtual Assets Regulatory Framework (FSA, formerly CMA) or Central Bank of Oman payment regulations?
  2. What consent and cross-border transfer rules apply under Oman's Personal Data Protection Law (Royal Decree 6/2022)?

---

### 3.4 Philippines (`PH`)

1. **Money Transmission, E-Money & ROSCA (*Paluwagan*) Licensing:** Do Bangko Sentral ng Pilipinas (BSP) money service business (MSB), remittance, or Electronic Money Issuer (EMI) rules apply to a non-custodial software tool coordinating a private *paluwagan*? Could the app trigger:
   - Deposit-taking under the General Banking Law?
   - Investment contract / security offering rules under the Securities Regulation Code (SRC), given zero yield, fixed order, and no profit expectation?
   - Anti-gambling laws, given there is no lottery or chance?
2. **Flat Software Fee vs. Percentage Fee:** Under BSP, Philippine SEC, and BIR (including non-resident digital services VAT) rules, is a flat software fee treated differently from a percentage fee?
3. **Consumer Credit Law:** Could Philippine lending or consumer credit statutes (such as the Lending Company Regulation Act or Truth in Lending Act) apply to a zero-interest *paluwagan* where early-payout members receive funds before completing all contributions?
4. **BSP VASP Rules & SEC CASP Rules:**
   - Under BSP Circular No. 1108 (and any active VASP licensing moratorium), does a non-custodial smart-contract frontend fall outside the VASP definition?
   - Under the Philippine SEC's Crypto-Asset Service Provider (CASP) rules, could hosting a non-custodial ROSCA UI or allowing Filipino users to create invite-only USDC circles be deemed operating an unregistered CASP or conducting an unauthorized public offering? What registration, capital, disclosure, or geofencing requirements would apply?
5. **KYC/AML for Organizers & Platform:** Do Anti-Money Laundering Council (AMLC) rules or BSP Travel Rule requirements impose any KYC/AML obligations on (a) a non-custodial software provider, or (b) private *paluwagan* organizers, or do those duties apply only to regulated VASPs/exchanges used to on/off-ramp?
6. **Marketing to Diaspora & Domestic Users:** What restrictions under the Financial Products and Services Consumer Protection Act (FCPA, RA 11765) and SEC CASP marketing rules govern marketing the app to (a) Overseas Filipino Workers (OFWs) / Filipino diaspora abroad who may organize circles with family in the Philippines, and (b) residents inside the Philippines?
7. **Stablecoin & Tax Treatment (BIR):** How do BSP and SEC treat foreign-issued USD stablecoins (USDC) used in peer-to-peer savings circles? How does the Bureau of Internal Revenue (BIR) treat USDC contributions and *paluwagan* pot receipts?
8. **Data Protection:** What registration, Data Protection Officer (DPO), consent, and cross-border transfer obligations apply under the Data Privacy Act of 2012 (RA 10173) and National Privacy Commission (NPC) rules?
9. **Account-Level Custody (Email-Login Provider):** Under BSP Circular No. 1108 (VASP rules) and Philippine SEC CASP rules, would using an email-login wallet provider that holds or can recover user keys cause the software operator to be classified as a custodial VASP/CASP even though the *paluwagan* vault contract is non-custodial?
10. **Forfeiture on Exit:** Under the Philippine Civil Code (including provisions on penal clauses and unjust enrichment) and the Financial Products and Services Consumer Protection Act (RA 11765), is a rule where a member who exits after the *paluwagan* starts forfeits their future slot with no refund enforceable, and what disclosures or consent mechanics are required?
11. **Operator-Run Permissionless Keeper:** Under BSP payment system regulations and SEC CASP rules, does running an operator keeper bot that only triggers a permissionless payout function (with no special rights or discretion) constitute operating a payment system or executing virtual asset transfers on behalf of users?
12. **Gas Sponsorship as Service Fee:** Under BSP, Philippine SEC, and BIR (including non-resident digital services VAT) rules, does operator-paid gas sponsorship via a paymaster count as a service fee, taxable consideration, or regulated transaction facilitation?

---

## 4. Why We Block `IN`, `GH`, `ZA` (Placeholder)

The application includes a **configurable country blocklist** enforced at the access layer. By default, **India (`IN`)**, **Ghana (`GH`)**, and **South Africa (`ZA`)** are blocked.

The specific legal and regulatory rationale for maintaining or updating these blocks—and whether additional jurisdictions (such as `QA` or `KW`) should be added to the default blocklist prior to mainnet launch—will be confirmed by qualified legal counsel. No legal conclusions are asserted here.

---

## 5. Questions Added After the R7 Audit (`2026-11-29`)

These come from the owner's audit (`docs/reviews/R7-owner-audit.tr.md`, findings T-1, T-4 and section 5) and the response in `docs/reviews/R7-owner-audit-response.md`. They are questions only; no legal conclusion is stated.

1. **No refund on exit (T-1):** After a circle starts, a member who calls `leave` loses their payout slot and the contract returns **nothing**, including every contribution they have already paid; those contributions have already gone to earlier recipients. The app shows the amount at stake before the member confirms. For each corridor:
   - **UK:** Under the Consumer Rights Act 2015 (unfair terms), FCA Consumer Duty and unjust-enrichment principles, is such a rule enforceable, and does it matter that the rule is coded in an immutable contract that every member accepted before the start?
   - **PK:** Under the Contract Act 1872 (s.74 penalty/forfeiture), consumer protection laws and *fiqh* on *kameti*, is the forfeiture lawful? Would scholars treat it differently from a refund-at-the-end rule?
   - **GCC:** Under each state's civil code, consumer protection laws and AAOIFI / national Sharia standards, is it enforceable for a *jamiya*?
   - **PH:** Under the Civil Code (penal clauses, unjust enrichment) and RA 11765, is it enforceable for a *paluwagan*?
   - **All:** Which disclosure, consent or cooling-off mechanics would be required? Would a later alternative (exit by moving to the last slot, or an organizer-approved substitute member) be required or preferred?
2. **Adequacy of the country block:** India (IN), Ghana (GH) and South Africa (ZA) are blocked only by **IP geolocation** at the web edge (configurable list, fails closed when the country header is missing). A user can bypass it with a VPN, or by calling the permissionless contracts directly without our app. Is an IP-based block of the frontend, with no on-chain restriction, a sufficient and defensible measure for the software provider in each blocked country and in each target corridor? Are terms of use, self-declaration of residence, or other steps expected in addition? Should the list be extended before any mainnet use?
3. **Control framing (rules versus organizer):** The RFP's legal reasoning is that "a vault only the organizer controls means no company holds the pot". Our vault goes further: the organizer controls set-up only (approving members, proposing order and dates that every member must confirm, starting, cancelling while forming), and **nobody, the organizer included, can move funds outside the coded rules**. In each corridor, does this rules-only design change the analysis of who, if anyone, "holds" or "transmits" the funds, compared with an organizer-controlled vault? Does it change the organizer's own licensing or KYC/AML exposure (cross-cutting question 4)?
4. **Permanently stuck funds (T-4):** By design there is no rescue path. If the USDC issuer blocklists a recipient or the vault, the money stays in the vault forever (cross-cutting question 11). Separately, if a member loses their device and passkey, their payout goes to an account they cannot reach; recovery depends on the wallet provider (Cartridge), not on us. Does either outcome create liability or disclosure duties for the software provider or the organizer? What must users be told before joining?
