// Blog & Insights: the articles themselves, the single "Latest Insights"
// card on the homepage, the "All articles" page, and the article reader.
//
// Everything renders from BLOG_ARTICLES below, so a title, summary or reading
// time lives in exactly one place. Before this module existed the same four
// titles were typed out three times (index.html's blog page, the homepage
// preview in pages/home.js, and the article data in app.js), which is how the
// homepage cards once ended up opening the wrong articles (see WI-22).
//
// Honesty rules these articles follow (WI-22 removed two that broke them):
//   * No invented market statistics. Every figure is either sourced (and the
//     source is listed at the end of the article) or arithmetic labelled as
//     an illustration.
//   * `checked` records when the facts were last verified against those
//     sources. It is not a publication date and must not be presented as one;
//     bump it only after actually re-checking the figures.
//   * Claims about OMARI itself must match what the product really does (the
//     Verified badge, property requests, in-app messages). Virtual tours and
//     video calls are not real features and are not mentioned.
//
// Body markup is a deliberately tiny convention, rendered by
// articleBodyToHtml(): "## " heading, "- " bullet, "1. " numbered step,
// "> " callout, otherwise a paragraph; **bold** and [label](https://...) work
// inline. Text is HTML-escaped before any of that is applied.

import { escapeHtml } from './rendering.js';
import { OM2, CM, T } from './ui-primitives.js';

// The one article the homepage "Latest Insights" strip shows. Change this id
// to feature a different article; everything else follows.
export const FEATURED_ARTICLE_ID = 'b3';

// Display order on the "All articles" page.
export const BLOG_ORDER = ['b3', 'b2', 'b5', 'b6'];

export var BLOG_ARTICLES = {
  b2:{
    cat: 'Buying Guide',
    icon: '📋',
    tone: 'bi1',
    checked: 'November 2026',
    title: 'Ardhi Sasa in 2026: how to check a title before you pay',
    summary: "What Kenya's digital land registry covers today, how to run an official search, and the checks a search cannot do for you.",
    body: [
      "Ardhi Sasa is the government's National Land Information Management System. It moves land searches, transfers, registrations and stamp duty payments online, so you can confirm who owns a parcel without relying on paper files that can go missing or be altered. It is the most useful single check a buyer can run, but only where a registry has moved onto it, and only for the questions a register can answer.",
      "## Where Ardhi Sasa works today",
      "- President Uhuru Kenyatta launched the platform on 27 April 2021, and the Nairobi registry stopped taking manual applications that day. The plan at the time was 20 more counties by the end of 2021 and the whole country by the end of 2022.",
      "- That timeline slipped badly. A report presented to MPs in August 2026 showed that only 2 of the 83 land registries run by the State Department for Lands, Nairobi and Murang'a, were fully digitised and migrated. Phased rollouts are running in Mombasa, Kiambu, Machakos and Isiolo, and newly onboarded registration sections in Mombasa moved onto the platform exclusively from 20 July 2026.",
      "- Stamp duty went digital everywhere. The National Stamp Duty Module, part of Ardhi Sasa, was rolled out countrywide in February 2026, so stamp duty is assessed and paid through Ardhi Sasa and its ArdhiPay payment module even where the registry itself still works on paper.",
      "- In November 2026 the government launched the World Bank-supported Housing Finance, Lands and Sustainable Investments (HOFLASI) project, starting with field assessments of 18 land registries in eight counties.",
      "## Plan around outages",
      "Ardhi Sasa was unavailable from 1 September 2026, and the Law Society of Kenya publicly asked the Ministry for an explanation and a restoration timeline. It went down again on 21 September with a notice that cited only a “technical problem”. While the platform is offline, searches, transfers, registrations and stamp duty payments all stall.",
      "> Before you agree a completion date, check that the platform is up, and make sure your sale agreement says what happens if registration is delayed by an outage.",
      "## How to run an official search",
      "If the land sits in a registry that has moved onto Ardhi Sasa:",
      "1. Register at [ardhisasa.lands.go.ke](https://ardhisasa.lands.go.ke) with your national ID number and verify the account. Foreign nationals cannot self-register the same way and have to raise a support ticket to be verified.",
      "2. Choose the land search service and enter the title number exactly as it appears on the title.",
      "3. Pay the search fee through ArdhiPay by M-Pesa, card or bank. The fee has long been KES 500; pay the amount the platform shows, because fees change by regulation.",
      "4. Download the official result and keep it with your transaction records.",
      "If the registry has not moved onto Ardhi Sasa, your advocate applies for the official search at that registry. Either way, run the search yourself or through your own advocate rather than relying on a copy the seller hands you, and repeat it just before you pay the balance: a search only shows the register on the day it was issued.",
      "## Reading the result",
      "- **Registered owner.** The name must match the seller's ID exactly. If a company owns the land, confirm its directors and its authority to sell through the Business Registration Service.",
      "- **Encumbrances.** Charges (a loan secured on the land), cautions, restrictions and inhibitions can each block or delay a transfer. Your sale agreement should require the seller to clear them before completion.",
      "- **Tenure and term.** For leasehold land, check how many years remain. Lenders want a long unexpired term: KMRC-backed mortgages, for example, need at least 40 years left on a lease.",
      "## What a clean search cannot tell you",
      "- **Whether the plot on the ground is the plot on the title.** Get the registry map and have a licensed surveyor locate the beacons before you pay anything beyond a refundable deposit.",
      "- **Whether someone else occupies or claims the land.** Visit with your surveyor, and talk to the neighbours and the area chief.",
      "- **Whether the seller owes land rates or land rent.** Ask for the county rates clearance certificate and, for leasehold land, the land rent clearance. The transfer needs them.",
      "- **Whether the sale needs consent.** Agricultural land needs Land Control Board consent, and many leases need the lessor's consent before a transfer.",
      "- **Whether the paper title is genuine.** Fake and duplicate titles exist, which is why the register, not the paper, is the authority. For onboarded registries the State Department for Lands has said that any title issued outside the system is null and void.",
      "## Where OMARI fits in",
      "A Verified badge on an OMARI listing means our team reviewed an ownership document (a title deed or a lease) that the lister submitted. Treat it as a first filter. It does not replace your own official search, which you should run on every property you intend to buy.",
      "## Sources",
      "- State Department for Lands: [Mombasa Ardhi Sasa rollout notice](https://lands.go.ke/state-department-lands-expands-digitization-mombasa-bringing-more-land-transactions-ardhisasa) (July 2026) and [National Stamp Duty Module rollout](https://www.lands.go.ke/state-department-lands-rolls-out-nsdm-countrywide-making-land-transactions-faster-and-transparent) (February 2026), lands.go.ke",
      "- The Standard: [MPs decry slow digitisation of Lands system](https://www.standardmedia.co.ke/business/amp/national/article/2001554596/mps-decry-slow-digitisation-of-lands-system-claim-cartels-behind-delay) (August 2026)",
      "- Kenyans.co.ke: [ArdhiSasa goes down again](https://www.kenyans.co.ke/news/127225-ardhisasa-goes-down-again-users-warned-disrupted-land-services) (September 2026)",
      "- Citizen Digital: [World Bank-supported land digitisation project launched](https://citizen.digital/article/government-launches-world-bank-supported-project-to-accelerate-land-digitisation-n394002) (November 2026)",
      "- Global Law Experts: [Ardhisasa explained](https://globallawexperts.com/ardhisasa-understanding-kenyas-digital-land-registration-and-administration-system/) (2026)",
    ].join('\n'),
  },

  b3:{
    cat: 'Financing',
    icon: '💰',
    tone: 'bi2',
    checked: 'November 2026',
    title: 'KMRC home loans in 2026: single-digit fixed rates and who qualifies',
    summary: 'How KMRC-backed mortgages work, what they cost next to an ordinary bank loan, and the rules your lender has to apply.',
    cta: 'mortgage',
    body: [
      "A KMRC-backed mortgage is the cheapest mainstream home loan in Kenya right now: a fixed rate below 10% for up to 25 years, on loans of up to KES 10.5 million. The catch is that it only funds homes you or your close family will live in, and your lender has to apply the Kenya Mortgage Refinance Company's rules to the letter.",
      "## How it works",
      "KMRC does not lend to you directly. It lends long-term money at about 5% fixed to banks, saccos and microfinance banks, known as primary mortgage lenders, using funds from the World Bank and the African Development Bank channelled through the National Treasury, plus bonds it issues locally. The lender then offers you a rate that stays fixed for the whole term. Co-op Bank and Standard Chartered advertise 9.5%, and rates across participating lenders run from about 8.9% to 9.9%.",
      "## The rules (KMRC criteria in force since 1 July 2025)",
      "- **Who can borrow:** Kenyan citizens over 18, salaried or self-employed, with income they can prove. Informal-sector earners qualify if they can show a steady income stream.",
      "- **What it funds:** buying a new or existing home, building on land you own, or buying land and building. Refinancing an existing mortgage, or converting an unsecured loan into one, does not qualify.",
      "- **Who lives there:** you or close relatives. Buy-to-let and holiday homes are out.",
      "- **Loan size:** up to KES 10.5 million, on a property with an open market value of no more than KES 15 million.",
      "- **Deposit:** lenders can finance up to 105% of the value where they hold insurance or cash-cover safeguards. Co-op Bank, for example, offers 100% financing under the scheme.",
      "- **Term:** up to 25 years, ending before you retire.",
      "- **Affordability:** your total monthly loan repayments, this mortgage included, generally cannot exceed two-thirds of your income. Lenders differ on whether they measure that against basic, gross or net pay, so ask yours which one it uses.",
      "- **Title:** clean, and either freehold or leasehold with at least 40 years left (or 20 years left when the loan ends).",
      "Older guides quote an income ceiling of KES 150,000 a month, later raised to KES 200,000. The current criteria set no separate income cap and rely on the loan cap and the affordability test instead, though an individual lender can still set limits of its own.",
      "## What it costs next to a bank loan",
      "Co-op Bank's own figures for a KES 3 million KMRC-backed loan: KES 63,005 a month over 5 years, KES 38,819 over 10 years and KES 26,210 over 25 years. Those repayments match a 9.5% fixed rate.",
      "For a bigger loan, here is KES 7 million over 20 years at 9.5% fixed, against 13.5%, the average mortgage rate the Central Bank of Kenya recorded for 2025:",
      "- **At 9.5%:** about KES 65,250 a month, and about KES 8.66 million in interest over the term.",
      "- **At 13.5%:** about KES 84,520 a month, and about KES 13.28 million in interest.",
      "Many ordinary bank mortgages are variable. Under the Central Bank's risk-based pricing model, banks now price loans as a reference rate (the Central Bank Rate, or the interbank rate known as KESONIA) plus a premium of their own, so your repayment moves whenever the reference rate does. The Central Bank Rate has stood at 8.75% since February 2026, and the Monetary Policy Committee held it there again on 7 October 2026. A fixed KMRC-backed rate does not move with it.",
      "Compare lenders before you sign. Banks publish their average rates on the Kenya Bankers Association's Total Cost of Credit portal, where average mortgage rates in November 2026 ranged from about 9% to almost 27%.",
      "## Tax relief on the interest",
      "If the loan funds the home you live in, you can deduct up to KES 360,000 of mortgage interest a year (KES 30,000 a month) from your taxable income, for one home, provided the loan comes from a lender the Income Tax Act recognises for the purpose, such as a bank. The Finance Act 2025 extended the deduction to loans for building a home, not only buying or improving one. At the 30% PAYE band, the full deduction cuts your tax by up to KES 108,000 a year.",
      "## How to apply",
      "1. **Get pre-qualified.** A lender checks your income, your credit reference bureau record and the two-thirds affordability test, then tells you how much you can borrow.",
      "2. **Pick a participating lender.** KMRC publishes the full list of primary mortgage lenders on its website. It includes banks such as Co-op Bank, NCBA, Standard Chartered, Stanbic and I&M Bank, as well as several saccos.",
      "3. **Find a property within the limits**, with a clean title. The lender arranges an independent valuation and the legal work.",
      "4. **Budget for closing costs:** stamp duty (4% of the value inside a municipality, 2% outside), legal fees, the valuation, and insurance, usually mortgage protection cover plus cover on the building. Some lenders finance part of these.",
      "## Watch-outs",
      "- Renting the house out breaches the owner-occupation condition.",
      "- KMRC's criteria allow early repayment, but read your lender's offer letter for any charges.",
      "- On leasehold property, the remaining term decides eligibility, so check it before you pay a deposit.",
      "- Ask every lender for the total cost of credit in writing, not just the headline rate.",
      "## Sources",
      "- KMRC: [types of home loans it refinances](https://kmrc.co.ke/61/what-type-housing-loans-are-offered-by-kmrc), kmrc.co.ke",
      "- Business Radar: [KMRC criteria summary](https://businessradar.co.ke/kenya-mortgage-refinance-company-kmrc/) (updated October 2026) and [mortgage rates on the KBA Total Cost of Credit portal](https://businessradar.co.ke/mortgage-rates-in-kenya/) (November 2026)",
      "- Kenyans.co.ke: [Co-op Bank KMRC repayment figures](https://www.kenyans.co.ke/featured/126801-how-much-you-pay-monthly-ksh-1m-ksh-2m-or-ksh-3m-kmrc-mortgage) (September 2026)",
      "- Business Daily: [KMRC eases access to cheap mortgages](https://www.businessdailyafrica.com/bd/markets/real-estate/kmrc-eases-access-to-cheap-mortgage-by-top-earners--4526514) and [how KMRC decides who gets affordable housing loans](https://www.businessdailyafrica.com/bd/economy/how-state-decides-who-gets-affordable-housing-loans-5022068)",
      "- Central Bank of Kenya: [Monetary Policy Committee press release, 7 October 2026](https://www.centralbank.go.ke/uploads/mpc_press_release/224745454_MPC%20Press%20Release%20-%20Meeting%20of%20October%207%202026.pdf)",
      "- The Kenya Times: [CBK Residential Mortgages Market Survey 2025](https://thekenyatimes.com/business/cbk-mortgage-rates-drop/)",
      "- PwC Worldwide Tax Summaries: [Kenya individual deductions](https://taxsummaries.pwc.com/Kenya/Individual/Deductions)",
    ].join('\n'),
  },

  b5:{
    cat: 'Buying Guide',
    icon: '🏠',
    tone: 'bi3',
    checked: 'November 2026',
    title: 'Renting vs buying in Kenya: run the numbers for 2026',
    summary: 'What a mortgage really costs each month next to rent, the cash you need upfront, and the questions that decide it.',
    cta: 'mortgage',
    body: [
      "Buying beats renting when two things hold: you stay long enough to recover the upfront costs, and the monthly cost of owning sits comfortably inside your budget. The interest rate decides how long “long enough” is. At a fixed single-digit rate, the case for buying is far stronger than at an ordinary bank rate.",
      "## Where rates stand in late 2026",
      "- The Central Bank Rate fell from 13% in August 2024 to 8.75% in February 2026, and the Monetary Policy Committee kept it there at its 7 October 2026 meeting.",
      "- The Central Bank's Residential Mortgages Market Survey put the average mortgage rate at 13.5% in 2025, down from 15.2% in 2024.",
      "- KMRC-backed loans carry fixed rates of about 9.5% for up to 25 years, on loans of up to KES 10.5 million for homes you live in. Our KMRC guide explains who qualifies.",
      "## A worked example",
      "> These are illustrative figures, not a quote. Swap in the price, rent and rate of the home you are actually looking at.",
      "Take an apartment priced at KES 8 million that would otherwise rent for KES 40,000 a month. You put down 10% (KES 800,000) and borrow KES 7.2 million over 20 years.",
      "- **Monthly repayment:** about KES 67,110 at 9.5% fixed, or about KES 86,930 at 13.5%.",
      "- **Cash before you move in:** the KES 800,000 deposit plus KES 320,000 in stamp duty (4% inside a municipality), before legal, valuation and bank fees.",
      "- **Where the money goes:** in year one at 9.5% you pay about KES 805,000, of which about KES 679,000 is interest and only about KES 127,000 reduces the loan. At 13.5%, about KES 967,000 of the KES 1,043,000 you pay in year one is interest.",
      "- **Tax relief:** the mortgage interest deduction of up to KES 360,000 a year is worth up to KES 108,000 a year (KES 9,000 a month) at the 30% PAYE band.",
      "- **Affordability:** a KES 67,110 repayment needs an income of at least about KES 100,700 a month under the two-thirds rule, before any other loans.",
      "Now compare five and ten years of each, assuming the price and the rent both stay flat and counting the equity you build as yours:",
      "- **Five years at 9.5%:** owning costs about KES 3,034,000 against KES 2,400,000 in rent. The home would need to gain about 8% in value for owning to draw level.",
      "- **Ten years at 9.5%:** about KES 5,280,000 against KES 4,800,000 in rent. A gain of about 6% draws level.",
      "- **Five years at 13.5%:** about KES 4,492,000 against KES 2,400,000. The home would need to gain about 26%.",
      "- **Ten years at 13.5%:** about KES 8,181,000 against KES 4,800,000. It would need to gain about 42%.",
      "The comparison leaves out service charges, maintenance, insurance and land rates on the owner's side, and rent increases plus whatever the renter earns by investing the deposit on the other. Add those for your own case. The shape holds either way: the lower and steadier the rate, the sooner buying pays.",
      "## Buying tends to make sense when",
      "- You expect to stay put for years. Stamp duty and legal fees are spent the day you buy, and early repayments are mostly interest.",
      "- The repayment passes the two-thirds test with room to spare, and you still have an emergency fund after the deposit and fees.",
      "- You can lock in a fixed rate, such as a KMRC-backed loan, so a rise in the Central Bank Rate cannot push your repayment up.",
      "- The title is clean and, for a flat, a sectional title exists or is in progress.",
      "## Renting tends to make sense when",
      "- Your job or family plans may move you within a few years.",
      "- The deposit and fees would empty your savings.",
      "- Rent on a comparable home is far below the monthly cost of owning, and you will actually invest the difference, for example in Treasury bills or a money market fund.",
      "## Other routes to owning",
      "- **Affordable Housing Programme:** units are allocated through the government's [Boma Yangu](https://bomayangu.go.ke) portal.",
      "- **Build in stages:** KMRC-backed loans can fund building on land you already own, and the Finance Act 2025 extended the mortgage interest deduction to construction loans.",
      "- **Sacco home loans:** some saccos now offer KMRC-backed mortgages at around 9%.",
      "Run your own numbers in the mortgage calculator, using a rate your lender has quoted in writing.",
      "## Sources",
      "- Central Bank of Kenya: [Monetary Policy Committee press release, 7 October 2026](https://www.centralbank.go.ke/uploads/mpc_press_release/224745454_MPC%20Press%20Release%20-%20Meeting%20of%20October%207%202026.pdf)",
      "- Nation: [Price of money is falling, but most Kenyans still can't afford a home](https://nation.africa/kenya/life-and-style/dn2/price-money-is-falling-but-majority-of-kenyans-cant-afford-homes-5534860) (2026)",
      "- The Kenya Times: [CBK Residential Mortgages Market Survey 2025](https://thekenyatimes.com/business/cbk-mortgage-rates-drop/)",
      "- Business Radar: [KMRC criteria summary](https://businessradar.co.ke/kenya-mortgage-refinance-company-kmrc/) (updated October 2026)",
      "- PwC Worldwide Tax Summaries: [Kenya individual deductions](https://taxsummaries.pwc.com/Kenya/Individual/Deductions)",
      "- The Standard: [Sacco unveils affordable home loans](https://standardmedia.co.ke/business/amp/real-estate/article/2001554441/sacco-unveils-affordable-home-loans) (2026)",
    ].join('\n'),
  },

  b6:{
    cat: 'Buying Guide',
    icon: '🌍',
    tone: 'bi2',
    checked: 'November 2026',
    title: 'Buying property in Kenya from abroad: a step-by-step guide for 2026',
    summary: 'Who can own what, the paperwork you need, how to check a property remotely, and how to pay without getting defrauded.',
    body: [
      "You can buy property in Kenya without flying home, but every step you cannot see in person needs an independent check. Most diaspora losses follow the same pattern: money paid before the title was verified, to someone who controlled every source of information about the deal.",
      "## 1. Know what you can own",
      "- Kenyan citizens can own freehold and leasehold land wherever they live. The 2010 Constitution allows dual citizenship for Kenyans by birth, so taking another nationality does not on its own end that right.",
      "- If you no longer hold Kenyan citizenship, the Constitution limits you to leasehold of up to 99 years (Article 65), and the Land Control Act bars transfers of agricultural land to non-citizens. Apartments and other leasehold property in towns remain open to you.",
      "## 2. Set up before you start looking",
      "- **KRA PIN:** apply on [iTax](https://itax.kra.go.ke). You need it to pay stamp duty and to register a transfer.",
      "- **Your own advocate:** only a practising advocate can do the conveyancing. Confirm they hold a current practising certificate with the Law Society of Kenya, and never rely on the seller's or the agent's advocate as your only lawyer.",
      "- **Ardhi Sasa account:** Kenyan citizens register with their ID number. Foreign nationals have to raise a support ticket to be verified.",
      "- **A Kenyan bank account:** not mandatory, but it makes stamp duty, land rates and utility payments easier later.",
      "## 3. Use a power of attorney properly",
      "- Prefer a specific power of attorney, limited to this purchase, over a general one.",
      "- Sign it before a notary public where you live and have it authenticated as your advocate directs, usually through the Kenyan embassy or high commission in that country. Then send the original home.",
      "- Register it before your attorney uses it. Land registries register powers of attorney on Form LRA 5 (general) or LRA 6 (specific) under the Land Registration (General) Regulations, 2017, and stamp duty is payable on the instrument.",
      "- Choose an attorney who gains nothing from the sale, and register a revocation once the job is done.",
      "## 4. Check the property from abroad",
      "- **Official search:** run it yourself on Ardhi Sasa where the registry is digitised, or have your advocate do it at the registry. Our Ardhi Sasa guide explains how to read the result.",
      "- **Survey:** have a licensed surveyor confirm that the beacons on the ground match the registry map.",
      "- **Independent eyes on site:** send someone who gains nothing from the sale (not the agent, not the seller's relative) to visit and record dated video.",
      "- **Clearances and consents:** the county land rates clearance, the land rent clearance for leasehold land, and Land Control Board consent for agricultural land.",
      "- **Apartments:** ask for a sectional title. The Sectional Properties Act, 2020 required long leases on flats to be converted to sectional titles within two years, by December 2022, so ask why if an older block has not converted.",
      "- **Off-plan:** search the land to confirm the developer owns it, check that the project has county building approval, National Construction Authority registration and a NEMA licence, and visit projects the developer has finished. Tie each payment to a construction milestone certified by your own quantity surveyor, and hold the money in an escrow or stakeholder arrangement rather than paying the developer outright.",
      "## 5. Pay safely",
      "- Pay only into your advocate's client account or an agreed escrow or stakeholder account. Never pay into a seller's or an agent's personal account.",
      "- Before every transfer, confirm the bank details by phone with your advocate, on a number you found independently. A common fraud is an email that appears to come from your lawyer announcing “new” bank details.",
      "- Send property money by bank transfer, not mobile money, and keep every SWIFT confirmation and receipt. You will need them for your tax records and if you ever sell and move the money back out.",
      "- Agree the price in Kenya shillings, and plan for the exchange rate moving between the deposit and completion.",
      "## 6. Budget for the costs",
      "- **Stamp duty:** 4% of the value inside a municipality and 2% outside, assessed against a government valuation and paid through Ardhi Sasa's stamp duty module.",
      "- **Advocate's fees:** charged on the statutory scale in the Advocates (Remuneration) Order.",
      "- **Search, valuation, survey and registration fees,** plus any agent's fee you agreed to.",
      "- **Capital gains tax** is the seller's cost: 15% of the gain since 1 January 2023, due when the transfer is registered.",
      "## 7. Financing from abroad",
      "Several Kenyan banks lend to Kenyans abroad, with terms on the deposit and on proof of foreign income that vary from bank to bank, so compare written offers. KMRC-backed loans need Kenyan citizenship, provable income and a home that you or close relatives will live in; ask lenders whether your situation qualifies.",
      "## Red flags",
      "- Pressure to pay a “booking fee” before you have seen an official search.",
      "- A seller who will not meet your advocate or cannot produce the original title.",
      "- A price far below comparable properties in the same area.",
      "- A title number that returns nothing, or a different owner, on an official search.",
      "- An agent who insists on supplying the lawyer, the surveyor and the bank account.",
      "## How OMARI helps",
      "- Post a property request describing what you want, and agents with matching properties respond to you.",
      "- Message agents and owners inside OMARI, so every promise stays on record.",
      "- Look for the Verified badge, which means our team reviewed an ownership document the lister submitted. Run your own official search anyway.",
      "## Sources",
      "- Constitution of Kenya, 2010, Articles 16 and 65",
      "- Kenya Law: [Land Registration (General) Regulations, 2017](https://new.kenyalaw.org/akn/ke/act/ln/2017/278/eng@2017-11-24)",
      "- State Department for Lands: [registration of sectional units](https://lands.go.ke/?p=1167), lands.go.ke",
      "- Kenya Revenue Authority: [capital gains tax FAQs](https://kra.go.ke/helping-tax-payers/faqs/capital-gain-taxes)",
      "- Global Law Experts: [Ardhisasa explained](https://globallawexperts.com/ardhisasa-understanding-kenyas-digital-land-registration-and-administration-system/) and [how to buy property in Kenya as a foreigner](https://globallawexperts.com/news/how-to-buy-property-in-kenya-as-a-foreigner) (2026)",
    ].join('\n'),
  },
};

// ── Pure helpers (no DOM; unit-tested directly) ─────────────────────────

var WORDS_PER_MINUTE = 200;

export function articleReadTime(article) {
  var words = String(article && article.body || '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .split(/\s+/).filter(Boolean).length;
  return Math.max(1, Math.round(words / WORDS_PER_MINUTE)) + ' min read';
}

// Applied to text that is already HTML-escaped. Only https links are turned
// into anchors; anything else stays as the literal text it was written as.
function inlineMarkup(escaped) {
  return escaped
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\[([^\]]+)\]\((https:\/\/[^)\s]+)\)/g, function (_, label, url) {
      return '<a href="' + url + '" target="_blank" rel="noopener noreferrer">' + label + '</a>';
    });
}

export function articleBodyToHtml(body) {
  var html = '';
  var openList = null; // 'ul' | 'ol' | null
  function closeList() { if (openList) { html += '</' + openList + '>'; openList = null; } }
  String(body || '').split('\n').forEach(function (raw) {
    var line = raw.trim();
    if (!line) { closeList(); return; }
    var m;
    if (line.indexOf('## ') === 0) {
      closeList();
      html += '<h3 class="ba-h">' + inlineMarkup(escapeHtml(line.slice(3))) + '</h3>';
    } else if (line.indexOf('- ') === 0) {
      if (openList !== 'ul') { closeList(); html += '<ul class="ba-ul">'; openList = 'ul'; }
      html += '<li>' + inlineMarkup(escapeHtml(line.slice(2))) + '</li>';
    } else if ((m = line.match(/^\d+\.\s+(.*)$/))) {
      if (openList !== 'ol') { closeList(); html += '<ol class="ba-ol">'; openList = 'ol'; }
      html += '<li>' + inlineMarkup(escapeHtml(m[1])) + '</li>';
    } else if (line.indexOf('> ') === 0) {
      closeList();
      html += '<p class="ba-note">' + inlineMarkup(escapeHtml(line.slice(2))) + '</p>';
    } else {
      closeList();
      html += '<p class="ba-p">' + inlineMarkup(escapeHtml(line)) + '</p>';
    }
  });
  closeList();
  return html;
}

// Category labels in the order the filter chips show them. 'all' is always
// first; the rest are only shown if at least one article uses them.
var CATEGORY_LABELS = { 'Buying Guide': 'Buying Guides', 'Financing': 'Financing' };

export function blogCategories() {
  var seen = {};
  BLOG_ORDER.forEach(function (id) { var a = BLOG_ARTICLES[id]; if (a) seen[a.cat] = true; });
  // Known categories in CATEGORY_LABELS order, then any new one as it appears.
  var keys = Object.keys(CATEGORY_LABELS).filter(function (cat) { return seen[cat]; })
    .concat(Object.keys(seen).filter(function (cat) { return !CATEGORY_LABELS[cat]; }));
  return [{ key: 'all', label: 'All' }].concat(
    keys.map(function (cat) { return { key: cat, label: CATEGORY_LABELS[cat] || cat }; })
  );
}

// The whole card opens the article on a click. Keyboards and screen readers get
// a real button on the title (its click bubbles to the card), so the card keeps
// its article structure instead of being announced as one long button.
function cardAttrs(id) {
  return ' data-article="' + id + '"'
    + ' onclick="openBlogArticle(\'' + id + '\')"';
}

function cardTitleHtml(a) {
  return '<div class="blog-title"><button type="button" class="blog-title-btn">' + escapeHtml(a.title) + '</button></div>';
}

export function blogCardHtml(id) {
  var a = BLOG_ARTICLES[id];
  if (!a) return '';
  return '<article class="blog-card"' + cardAttrs(id) + '>'
    + '<div class="blog-img ' + a.tone + '" aria-hidden="true">' + a.icon + '</div>'
    + '<div class="blog-body">'
      + '<div class="blog-cat">' + escapeHtml(a.cat) + '</div>'
      + cardTitleHtml(a)
      + '<div class="blog-sum">' + escapeHtml(a.summary) + '</div>'
      + '<div class="blog-meta">' + articleReadTime(a) + ' · Facts checked ' + escapeHtml(a.checked) + '</div>'
    + '</div>'
  + '</article>';
}

// The homepage shows exactly one article: FEATURED_ARTICLE_ID, laid out as a
// single wide card. Everything else lives on the "All articles" page.
export function latestInsightCardHtml() {
  var id = BLOG_ARTICLES[FEATURED_ARTICLE_ID] ? FEATURED_ARTICLE_ID : BLOG_ORDER[0];
  var a = BLOG_ARTICLES[id];
  if (!a) return '';
  return '<article class="blog-card blog-feature"' + cardAttrs(id) + '>'
    + '<div class="blog-img ' + a.tone + '" aria-hidden="true">' + a.icon + '</div>'
    + '<div class="blog-body">'
      + '<div class="blog-cat">' + escapeHtml(a.cat) + '</div>'
      + cardTitleHtml(a)
      + '<div class="blog-sum">' + escapeHtml(a.summary) + '</div>'
      + '<div class="blog-meta">' + articleReadTime(a) + ' · Facts checked ' + escapeHtml(a.checked) + '</div>'
      + '<span class="blog-more">Read article →</span>'
    + '</div>'
  + '</article>';
}

export function blogGridHtml(cat) {
  return BLOG_ORDER
    .filter(function (id) { var a = BLOG_ARTICLES[id]; return a && (!cat || cat === 'all' || a.cat === cat); })
    .map(blogCardHtml)
    .join('');
}

export function blogFiltersHtml(active) {
  var current = active || 'all';
  return blogCategories().map(function (c) {
    var on = c.key === current;
    return '<button type="button" class="fc' + (on ? ' on' : '') + '" data-blog-cat="' + escapeHtml(c.key) + '"'
      + ' aria-pressed="' + (on ? 'true' : 'false') + '"'
      + ' onclick="filterBlog(this.getAttribute(\'data-blog-cat\'))">' + escapeHtml(c.label) + '</button>';
  }).join('');
}

// Shared links open the app at /?article=<id>; captureArticleLinkFromUrl()
// below turns that back into the open article. The root path is used rather
// than /blog because it is guaranteed to serve the app on every host.
export function articleShareUrl(id, origin) {
  return String(origin || '').replace(/\/+$/, '') + '/?article=' + encodeURIComponent(id);
}

export function articleIdFromSearch(search) {
  var id = new URLSearchParams(search || '').get('article');
  return id && Object.prototype.hasOwnProperty.call(BLOG_ARTICLES, id) ? id : null;
}

// ── DOM wiring ──────────────────────────────────────────────────────────

var _blogFilter = 'all';

export function renderBlogPage() {
  var filters = document.getElementById('blog-filters');
  var grid = document.getElementById('blog-grid');
  if (filters) filters.innerHTML = blogFiltersHtml(_blogFilter);
  if (grid) grid.innerHTML = blogGridHtml(_blogFilter);
}

export function filterBlog(cat) {
  _blogFilter = cat || 'all';
  renderBlogPage();
}

function articleActionsHtml(id, a) {
  var html = '<div class="ba-actions">'
    + '<button type="button" class="btn bgo" onclick="shareBlogArticle(\'' + id + '\')">📤 Share article</button>';
  if (a.cta === 'mortgage') {
    html += '<button type="button" class="btn bg" onclick="CM(\'m-blog\');OM2(\'m-mortg\');calcMortg()">🧮 Mortgage calculator</button>';
  }
  html += '<button type="button" class="btn bg" onclick="CM(\'m-blog\');SP(\'requests\')">📝 Post a property request</button>'
    + '<button type="button" class="btn bg" onclick="CM(\'m-blog\');SP(\'blog\')">← All articles</button>'
  + '</div>';
  return html;
}

export function openBlogArticle(id) {
  var a = BLOG_ARTICLES[id];
  if (!a) { if (typeof window.SP === 'function') window.SP('blog'); return; }
  var modal = document.getElementById('m-blog');
  if (!modal) {
    modal = document.createElement('div');
    modal.id = 'm-blog';
    modal.className = 'mo';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.addEventListener('click', function (e) { if (e.target === modal) CM('m-blog'); });
    document.body.appendChild(modal);
  }
  modal.setAttribute('aria-label', a.title);
  modal.innerHTML = '<div class="md mdw blog-modal">'
    + '<div class="mh"><div>'
      + '<div class="ba-kicker">' + escapeHtml(a.cat) + ' · ' + articleReadTime(a) + '</div>'
      + '<div class="mt ba-title">' + escapeHtml(a.title) + '</div>'
      // When the facts were last verified, not a publication date (see the
      // header comment); WI-22 removed invented bylines and dates.
      + '<div class="ba-checked">Facts checked ' + escapeHtml(a.checked) + '</div>'
    + '</div><button class="mx" aria-label="Close article" onclick="CM(\'m-blog\')">✕</button></div>'
    + '<div class="mb"><div class="blog-article">' + articleBodyToHtml(a.body) + '</div>'
      + articleActionsHtml(id, a)
    + '</div>'
  + '</div>';
  OM2('m-blog');
  var md = modal.querySelector('.md');
  if (md) md.scrollTop = 0;
}

export function shareBlogArticle(id) {
  var a = BLOG_ARTICLES[id];
  if (!a) return;
  var url = articleShareUrl(id, window.location.origin);
  if (navigator.share) {
    navigator.share({ title: a.title, text: a.summary, url: url }).catch(function () {});
    return;
  }
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(url).then(
      function () { T('Article link copied'); },
      function () { T('Share this link: ' + url); }
    );
    return;
  }
  T('Share this link: ' + url);
}

// Opens the article a shared /?article=<id> link points at, on the blog page
// underneath it so closing the article lands somewhere sensible. Same shape
// as app.js's captureNotifLinkFromUrl(): strip the param, then act once the
// rest of the app has booted.
export function captureArticleLinkFromUrl() {
  var id = articleIdFromSearch(window.location.search);
  if (!id) return;
  window.history.replaceState({}, '', window.location.pathname);
  var open = function () {
    if (typeof window.SP === 'function') window.SP('blog');
    openBlogArticle(id);
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', open);
  else setTimeout(open, 0);
}
