import { board, cmap, code, compare, funnel, process, quiz, table, timeline, tree, type Course } from "./kit.ts";

const py = (id: string, lines: [string, string][]) => code(`mf/${id}`, "python", lines);

// Classic frameworks (4Ps/7Ps, STP, SWOT, five forces, AIDA, AARRR) are presented as thinking tools, not laws.
// Example numbers are sample data for teaching.
const course: Course = {
  id: "marketing-fundamentals",
  title: "Marketing Fundamentals: strategy, the marketing mix and planning",
  category: "Marketing",
  level: "Beginner",
  hours: 36,
  blurb: "The ideas every kind of marketing rests on: customer value, research, segmentation and positioning, the 4Ps and 7Ps, pricing, consumer behaviour, branding, B2B vs B2C, traditional, guerrilla and growth marketing, and a complete marketing plan.",
  audience: "students and professionals new to marketing, founders, and specialists who want the strategic foundations",
  outcomes: [
    "Explain marketing as creating and capturing customer value",
    "Plan market research and segment, target and position a product",
    "Design a marketing mix (4Ps / 7Ps) and choose a pricing strategy with break-even maths",
    "Describe how consumers and businesses decide, and how brands are built",
    "Compare traditional, guerrilla, digital, growth and product marketing",
    "Write a marketing plan with SMART objectives, budget and measurement",
  ],
  tools: ["Spreadsheet / Python", "Survey tool", "Presentation or doc for the plan"],
  modules: [
    // ------------------------------------------------------------------------------------------------ module 1
    { id: "m1", title: "What marketing is", lessons: [
      { id: "mf-1-1", title: "Marketing and customer value", minutes: 40,
        goals: ["Define marketing", "Explain needs, wants and demand", "Trace how marketing thinking evolved"],
        beats: [
          { title: "Marketing is about value", say: [
              "Marketing is understanding customers, creating something of value for them, communicating and delivering it, and capturing value back (sales, loyalty).",
              "It's not just advertising — it includes what you make, how you price it, where it's available and how you treat customers.",
            ],
            visual: board("The marketing process", "Understand → create → deliver → capture value.",
              process("Marketing process", ["Understand customers", "Design a strategy", "Build the marketing mix", "Build relationships", "Capture value back"], { current: 0 })),
            terms: ["marketing", "customer value", "exchange"] },
          { title: "Needs, wants, demand", say: [
              "Needs are basic (food, belonging). Wants are needs shaped by culture and personality (a particular café). Demand is a want backed by ability to pay.",
              "Good marketing finds unmet needs; it doesn't invent needs from nothing.",
            ],
            visual: board("Needs → wants → demand", "Example: a student in the afternoon.",
              table("From need to demand", ["level", "example"], [["Need", "energy and a break"], ["Want", "an oat latte at the campus café"], ["Demand", "has money and time to buy it now"], ["Marketing's job", "be the obvious, available choice"]])),
            check: quiz("Which is a want rather than a need?", ["Water", "Feeling safe", "A specific brand of sparkling water", "Sleep"], 2, "The need is hydration; the specific brand is a want shaped by taste and marketing.") },
          { title: "How marketing thinking evolved", say: [
              "A common textbook model describes shifting orientations: production (make it cheaply), product (make it better), selling (push it hard), marketing (start from customer needs), and societal marketing (also consider society's long-term interest).",
              "All coexist today; the model is a lens for spotting a company's mindset, not a precise history.",
            ],
            visual: board("Marketing orientations", "A textbook model — useful for diagnosing mindsets.",
              timeline("Orientations (textbook model)", [["Production", "Make it available and cheap"], ["Product", "Make the best product"], ["Selling", "Persuade people to buy"], ["Marketing", "Start from customer needs"], ["Relationship", "Keep customers for life"], ["Societal", "Customer + society long term"]])),
            terms: ["marketing orientation", "societal marketing"] },
        ] },
      { id: "mf-1-2", title: "Market research", minutes: 50,
        goals: ["Plan a research project", "Choose primary vs secondary and qualitative vs quantitative", "Avoid biased questions"],
        beats: [
          { title: "The research process", say: [
              "Start with the decision you need to make, not with a survey. Then choose the cheapest method that answers it reliably.",
              "Secondary research first (existing reports, public statistics, your own sales data); primary research for what's missing.",
            ],
            visual: board("Research process", "Decision first, method second.",
              process("Market research", ["Define the decision", "Research objectives", "Secondary research", "Primary research plan", "Collect data", "Analyse", "Recommend + decide"], { current: 0 })),
            terms: ["primary research", "secondary research", "research objective"] },
          { title: "Choosing methods", say: [
              "Qualitative (interviews, focus groups, observation) explores why and how — small samples, rich insight. Quantitative (surveys, experiments, analytics) measures how many — larger samples, numbers.",
              "Typical sequence: interviews to discover the issues, then a survey to measure them.",
            ],
            visual: board("Qualitative vs quantitative", "Explore, then measure.",
              compare("Research types", ["Qualitative", ["Interviews, focus groups, observation", "Why and how", "Small samples", "Rich, not statistically representative"]], ["Quantitative", ["Surveys, experiments, analytics", "How many, how much", "Larger samples", "Numbers you can compare and test"]])),
            check: quiz("Which survey question is least biased?", ["'Don't you agree our new app is easier?'", "'How easy or difficult was it to book an appointment?'", "'How much do you love our service?'", "'Why is our competitor worse?'"], 1,
              "Neutral wording with balanced answer options. The others lead respondents toward an answer.") },
          { title: "Sampling and pitfalls", say: [
              "Who you ask matters as much as what you ask. Surveying only your followers tells you about fans, not the market.",
              "Watch for: leading questions, small or unrepresentative samples, people saying what they think you want to hear, and confusing stated intent with real behaviour.",
            ],
            visual: board("Research pitfalls", "Ways research misleads.",
              cmap("Common pitfalls", ["Leading questions", "Biased sample", "Too small a sample", "Social desirability", "Intent ≠ behaviour", "Confirmation bias"])),
            terms: ["sample", "bias", "representative"] },
        ] },
    ] },
    // ------------------------------------------------------------------------------------------------ module 2
    { id: "m2", title: "Marketing strategy", lessons: [
      { id: "mf-2-1", title: "Segmentation, targeting and positioning (STP)", minutes: 55,
        goals: ["Segment a market", "Choose target segments", "Write a positioning statement"],
        beats: [
          { title: "Segmentation", say: [
              "Divide the market into groups with similar needs who respond similarly to marketing. Common bases: demographic, geographic, psychographic (lifestyle, values) and behavioural (usage, benefits sought).",
              "Behavioural and needs-based segments are often the most useful because they connect directly to why people buy.",
            ],
            visual: board("Segmentation bases", "Four ways to slice a market.",
              tree("Segment by", [["m", "Market"], ["d", "Demographic", "m"], ["g", "Geographic", "m"], ["p", "Psychographic", "m"], ["b", "Behavioural", "m"], ["d1", "Age, income", "d"], ["g1", "City, climate", "g"], ["p1", "Values", "p"], ["p2", "Lifestyle", "p"], ["b1", "Usage rate", "b"], ["b2", "Benefit sought", "b"]])),
            terms: ["segmentation", "psychographic", "behavioural segmentation"] },
          { title: "Targeting", say: [
              "Evaluate each segment: size and growth, how well you can serve it, competition, and profitability. Pick one or a few.",
              "Strategies range from mass (one offer for all) to differentiated (offers per segment) to niche (one small segment) to one-to-one.",
            ],
            visual: board("Evaluating segments", "Sample: a fitness app.",
              table("Segment scorecard (1–5)", ["segment", "size", "fit", "competition", "pick?"], [["Busy parents", "4", "5", "3 (medium)", "yes"], ["Students", "5", "3", "5 (crowded)", "maybe"], ["Retirees", "3", "4", "2 (low)", "yes"], ["Athletes", "2", "2", "5 (crowded)", "no"]])),
            check: quiz("A segment is large but crowded with strong competitors, and your product fits it poorly. Best move?", ["Target it — it's large", "Prioritise segments with better fit and less competition", "Target everyone", "Lower prices to zero"], 1, "Size alone doesn't make a segment attractive; fit and competition decide whether you can win.") },
          { title: "Positioning", say: [
              "Positioning is the place you want to own in customers' minds relative to competitors.",
              "Template: For [target] who [need], [brand] is the [category] that [key benefit], because [reason to believe]. Unlike [competitor], we [difference].",
            ],
            visual: board("Positioning statement", "Target + need + category + benefit + proof + difference.",
              process("Build the statement", ["Target customer", "Their need", "Category", "Key benefit", "Reason to believe", "Point of difference"], { current: 3 })),
            terms: ["positioning", "point of difference", "reason to believe"] },
        ] },
      { id: "mf-2-2", title: "Analysing the situation", minutes: 50,
        goals: ["Run a SWOT analysis", "Analyse competitors", "Use the five forces to assess an industry"],
        beats: [
          { title: "SWOT", say: [
              "Strengths and weaknesses are internal (you control them); opportunities and threats are external (market, technology, regulation, competitors).",
              "The value is in the next step: use strengths to seize opportunities, fix weaknesses that threats would exploit.",
            ],
            visual: board("SWOT: a neighbourhood bakery", "Internal vs external, helpful vs harmful.",
              table("SWOT", ["", "helpful", "harmful"], [["Internal", "S: loyal locals, great sourdough", "W: no online ordering"], ["External", "O: office lunch demand nearby", "T: supermarket opening a bakery"]])),
            terms: ["SWOT", "internal", "external"] },
          { title: "Competitors and the five forces", say: [
              "Competitor analysis: who they target, how they position, price, channels, strengths and weak spots — including indirect competitors and substitutes.",
              "Porter's five forces assess how attractive an industry is: rivalry, threat of new entrants, threat of substitutes, buyer power and supplier power.",
            ],
            visual: board("Five forces", "What shapes profitability in an industry.",
              cmap("Industry rivalry", ["New entrants", "Substitutes", "Buyer power", "Supplier power", "Existing competitors"], "Porter's five forces")),
            check: quiz("For a taxi company, a ride-hailing app is mainly which force?", ["Supplier power", "Threat of substitutes / new entrants", "Buyer power", "None"], 1, "It meets the same need in a new way and entered the market — substitute and new entrant pressure.") },
        ] },
    ] },
    // ------------------------------------------------------------------------------------------------ module 3
    { id: "m3", title: "The marketing mix", lessons: [
      { id: "mf-3-1", title: "The 4Ps", minutes: 50,
        goals: ["Explain product, price, place and promotion", "Keep the mix consistent", "Apply the product life cycle"],
        beats: [
          { title: "Product, price, place, promotion", say: [
              "Product: what you offer (features, quality, design, brand, packaging, support). Price: what customers pay and how. Place: how it reaches them (channels, distribution). Promotion: how you communicate.",
              "The Ps must fit together: a premium product sold at discount prices in bargain stores sends mixed signals.",
            ],
            visual: board("The 4Ps", "Decisions that must fit together.",
              table("4Ps for a premium coffee brand", ["P", "decision"], [["Product", "single-origin beans, recyclable bags"], ["Price", "premium, subscription discount"], ["Place", "own site, specialty cafés"], ["Promotion", "origin stories, tastings, creators"]])),
            terms: ["marketing mix", "4Ps", "distribution channel"] },
          { title: "Product life cycle", say: [
              "Products typically move through introduction, growth, maturity and decline — the mix should change with each stage.",
              "Introduction: build awareness. Growth: expand distribution. Maturity: differentiate, defend share. Decline: harvest, refresh or retire.",
            ],
            visual: board("Product life cycle", "The mix changes as the product ages.",
              timeline("Life-cycle stages", [["Introduction", "awareness, early adopters"], ["Growth", "more channels, competitors arrive"], ["Maturity", "differentiate, defend share"], ["Decline", "harvest, refresh or retire"]])),
            check: quiz("A product is in maturity with many similar competitors. Most useful focus?", ["Building basic awareness", "Differentiation and loyalty", "Ignoring competitors", "Stopping all promotion"], 1, "In maturity, growth slows and rivals are many — standing out and keeping customers matter most.") },
        ] },
      { id: "mf-3-2", title: "The 7Ps for services", minutes: 40,
        goals: ["Explain why services need extra Ps", "Design people, process and physical evidence"],
        beats: [
          { title: "Why services are different", say: [
              "Services are intangible (can't be tried first), inseparable (made while consumed), variable (depend on who delivers) and perishable (an empty seat can't be sold later).",
              "So three more Ps matter: people, process and physical evidence.",
            ],
            visual: board("Service characteristics", "Why the 4Ps aren't enough.",
              cmap("Services are…", ["Intangible", "Inseparable", "Variable", "Perishable"])),
            terms: ["intangibility", "perishability", "service marketing"] },
          { title: "People, process, physical evidence", say: [
              "People: staff skills and attitude are part of the product. Process: how smoothly the service runs from booking to follow-up. Physical evidence: tangible cues — the space, website, uniforms, receipts, reviews.",
              "Ask the class to apply the 3 extra Ps to their favourite café or their university.",
            ],
            visual: board("The extra 3Ps", "Example: a dental clinic.",
              table("Service Ps", ["P", "dental clinic example"], [["People", "friendly, well-trained staff"], ["Process", "online booking, reminders, short waits"], ["Physical evidence", "clean rooms, clear website, reviews"]])),
            check: quiz("A hotel guest judges cleanliness from fresh towels and a spotless lobby. Which P is that?", ["Price", "Physical evidence", "Place", "Promotion"], 1, "Tangible cues that signal the quality of an intangible service.") },
        ] },
      { id: "mf-3-3", title: "Pricing strategies and break-even", minutes: 55,
        goals: ["Compare pricing strategies", "Compute contribution margin and break-even", "Understand psychological pricing"],
        beats: [
          { title: "Pricing strategies", say: [
              "Cost-plus adds a markup to cost — simple, ignores customers. Value-based prices on perceived value — needs research. Competition-based follows the market.",
              "Launch strategies: skimming (start high, lower later) vs penetration (start low to win share fast). Plus freemium, bundles and tiered pricing.",
            ],
            visual: board("Pricing strategies", "Pick by goal, costs, competition and perceived value.",
              table("Strategies", ["strategy", "use when"], [["Cost-plus", "simple products, stable costs"], ["Value-based", "unique value customers recognise"], ["Competition-based", "commodity-like markets"], ["Skimming", "innovation, early adopters pay more"], ["Penetration", "network effects, win share fast"], ["Freemium", "low cost per extra user"], ["Bundling / tiers", "different willingness to pay"]])),
            terms: ["cost-plus", "value-based pricing", "skimming", "penetration pricing"] },
          { title: "Break-even analysis", say: [
              "Contribution per unit = price − variable cost. Break-even units = fixed costs ÷ contribution.",
              "The program compares four prices. Higher price → fewer units needed to break even — but you may sell fewer. Combine this with research on demand.",
            ],
            visual: board("Break-even at four prices", "Sample: a reusable bottle brand.",
              py("breakeven", [
                ["fixed_costs = 30000", "Rent, salaries, tooling — paid regardless of sales."],
                ["variable_cost = 10", "Cost per bottle: materials, packaging, shipping."],
                ["for price in (15, 20, 25, 30):", "Try several prices."],
                ["    contribution = price - variable_cost", "What each sale contributes to fixed costs."],
                ["    units = fixed_costs / contribution", "Sales needed to cover fixed costs."],
                ["    margin = contribution / price", "Contribution as a share of price."],
                ["    print(f'price {price}: per unit {contribution:>2}  margin {margin:.0%}  units {units:,.0f}')", ""],
              ])),
            check: quiz("Variable cost 10, fixed costs 30 000, price 25. Break-even units?", ["1 200", "2 000", "3 000", "1 500"], 1, "Contribution = 25 − 10 = 15; 30 000 ÷ 15 = 2 000 units.") },
          { title: "Psychological pricing", say: [
              "Charm prices (9.99), anchoring (showing a higher reference price), decoy options that make the target option look better, and framing ('less than a coffee a day').",
              "Use them honestly — fake 'was' prices and hidden fees break consumer-protection rules in many countries and destroy trust.",
            ],
            visual: board("Pricing psychology", "How prices are perceived.",
              compare("Persuasion vs manipulation", ["Fair techniques", ["Clear tiers with a recommended option", "Real anchors (true list price)", "Annual discount framing", "Bundles with genuine savings"]], ["Avoid", ["Fake 'was' prices", "Hidden fees at checkout", "Fake countdown timers", "Pre-ticked add-ons"]])),
            terms: ["anchoring", "decoy effect", "charm pricing"] },
        ] },
    ] },
    // ------------------------------------------------------------------------------------------------ module 4
    { id: "m4", title: "Customers and brands", lessons: [
      { id: "mf-4-1", title: "Consumer behaviour", minutes: 50,
        goals: ["Describe the buyer decision process", "Identify influences on buying", "Recognise common biases"],
        beats: [
          { title: "The decision process", say: [
              "A classic model: need recognition → information search → evaluation of alternatives → purchase → post-purchase behaviour.",
              "Low-involvement purchases (snacks) skip steps; high-involvement ones (a laptop, a course) go through all of them, often several times.",
            ],
            visual: board("Buyer decision process", "Marketing can help at every step.",
              process("Decision stages", ["Need recognition", "Information search", "Evaluate alternatives", "Purchase", "Post-purchase feelings"], { current: 2 })),
            terms: ["buyer decision process", "involvement", "cognitive dissonance"] },
          { title: "What influences buyers", say: [
              "Cultural (values, subculture, class), social (family, friends, reference groups, influencers), personal (age, occupation, lifestyle) and psychological (motivation, perception, beliefs).",
              "Behavioural economics adds shortcuts: social proof, loss aversion, defaults, scarcity — powerful, so use them ethically.",
            ],
            visual: board("Influences on buying", "Why people choose what they choose.",
              cmap("Buyer", ["Culture", "Social groups", "Family", "Lifestyle", "Motivation", "Perception", "Social proof", "Loss aversion"])),
            check: quiz("'4 000 people booked this week' on a course page uses which principle?", ["Scarcity", "Social proof", "Anchoring", "Reciprocity"], 1, "Others' choices signal that it's a good choice. It must be true to be ethical — and legal.") },
          { title: "After the purchase", say: [
              "After a big purchase, buyers often doubt their choice. Reassure them: confirmation emails, onboarding, easy support, and invitations to share their experience.",
              "Satisfied customers repurchase and recommend; dissatisfied ones tell others — handle complaints quickly and fairly.",
            ],
            visual: board("Post-purchase", "The sale is the start of the relationship.",
              funnel("Customer after purchase", [["Bought", "confirmation + thank you"], ["Onboarded", "quick first success"], ["Satisfied", "support when needed"], ["Repeat buyer", "relevant offers"], ["Advocate", "reviews + referrals"]])),
            terms: ["post-purchase dissonance", "customer satisfaction", "advocacy"] },
        ] },
      { id: "mf-4-2", title: "Brand building", minutes: 45,
        goals: ["Define brand and brand equity", "Build a brand platform", "Keep a brand consistent"],
        beats: [
          { title: "What a brand is", say: [
              "A brand is what people think and feel about you — built from every experience, not just a logo.",
              "Brand equity is the extra value a brand name adds: people choose it, pay more, forgive mistakes and recommend it.",
            ],
            visual: board("Brand platform", "From purpose to look and feel.",
              tree("Brand platform", [["b", "Brand"], ["p", "Purpose", "b"], ["v", "Values", "b"], ["pe", "Personality", "b"], ["pr", "Promise", "b"], ["i", "Identity", "b"], ["i1", "Name + logo", "i"], ["i2", "Colours, type", "i"], ["i3", "Tone of voice", "i"]])),
            terms: ["brand", "brand equity", "brand identity", "tone of voice"] },
          { title: "Consistency and touchpoints", say: [
              "Every touchpoint either builds or weakens the brand: packaging, website, customer service, social replies, invoices.",
              "A short brand guideline (logo use, colours, typography, tone of voice with examples) keeps teams and partners consistent.",
            ],
            visual: board("Brand touchpoints", "The brand is the sum of experiences.",
              table("Touchpoint audit", ["touchpoint", "on-brand?", "fix"], [["Website", "yes", "—"], ["Packaging", "partly", "update old stock"], ["Support emails", "no — cold tone", "rewrite templates"], ["Social replies", "yes", "—"], ["Invoices", "no — generic", "add brand template"]])),
            check: quiz("A brand promises 'friendly, human service' but its support emails are robotic templates. What's the problem?", ["None — emails don't matter", "The experience contradicts the promise, weakening trust", "The logo is wrong", "Prices are too high"], 1, "Brands are built by experiences; broken promises at any touchpoint erode equity.") },
        ] },
      { id: "mf-4-3", title: "B2B vs B2C marketing", minutes: 40,
        goals: ["Contrast business and consumer buying", "Map a buying committee", "Adapt tactics"],
        beats: [
          { title: "How businesses buy", say: [
              "B2B purchases involve several people (users, influencers, budget holders, approvers, procurement), longer cycles and rational criteria like ROI and risk — though emotions (trust, career risk) still matter.",
              "B2C purchases are often individual, faster and more emotional or habitual.",
            ],
            visual: board("B2B vs B2C", "Same principles, different buying process.",
              compare("Buying differences", ["B2B", ["Buying committee", "Long cycles, contracts", "ROI, risk, integration", "Relationships + account managers", "Content: case studies, demos"]], ["B2C", ["Individual or household", "Short, often impulse", "Emotion, habit, price", "Brand + convenience", "Content: social, ads, reviews"]])),
            terms: ["B2B", "B2C", "buying committee"] },
          { title: "The buying committee", say: [
              "Each role needs different information: users want ease, finance wants ROI, IT wants security, the champion needs material to convince others.",
              "Account-based marketing (ABM) targets a set of named companies with tailored content for each role.",
            ],
            visual: board("Who decides a software purchase?", "Give each role what they need.",
              table("Buying committee", ["role", "cares about", "give them"], [["User", "ease, time saved", "demo, trial"], ["Champion", "looking good internally", "business case slides"], ["Finance", "cost, ROI", "ROI calculator"], ["IT / security", "risk, integration", "security docs"], ["Decision-maker", "strategy fit", "case study, roadmap"]])),
            check: quiz("Your trial users love the product but deals stall. Likely missing?", ["More ads to users", "Material for finance and security, and a champion's business case", "A new logo", "Lower prices for users"], 1, "In B2B, users rarely sign alone. Equip the other committee members.") },
        ] },
    ] },
    // ------------------------------------------------------------------------------------------------ module 5
    { id: "m5", title: "Channels and communication", lessons: [
      { id: "mf-5-1", title: "Integrated marketing communications", minutes: 45,
        goals: ["Name the promotion tools", "Plan a consistent campaign across tools", "Use AIDA to structure messages"],
        beats: [
          { title: "The promotion mix", say: [
              "Advertising, public relations, sales promotion, personal selling, direct marketing and digital/social. Each has strengths and costs.",
              "Integrated marketing communications means one consistent message across all of them, each tool doing its part.",
            ],
            visual: board("Promotion mix", "One message, many tools.",
              table("Promotion tools", ["tool", "strength", "watch out"], [["Advertising", "reach, brand building", "cost, ad avoidance"], ["Public relations", "credibility", "less control"], ["Sales promotion", "quick sales lift", "can cheapen the brand"], ["Personal selling", "complex, high-value sales", "expensive per contact"], ["Direct marketing", "targeted, measurable", "consent rules"], ["Digital / social", "targeting, interaction", "fragmented attention"]])),
            terms: ["IMC", "PR", "sales promotion", "personal selling"] },
          { title: "AIDA", say: [
              "A classic message model: Attention → Interest → Desire → Action. Use it to check an ad, landing page or sales email.",
              "Read a real ad together and label each part.",
            ],
            visual: board("AIDA", "Structure any persuasive message.",
              funnel("AIDA", [["Attention", "stop the scroll: image, headline"], ["Interest", "relevant problem or fact"], ["Desire", "benefits, proof, emotion"], ["Action", "one clear next step"]])),
            check: quiz("An ad has a great headline and benefits but no next step. Which AIDA stage is missing?", ["Attention", "Interest", "Desire", "Action"], 3, "Without a clear call to action, interest fades without conversion.") },
        ] },
      { id: "mf-5-2", title: "Traditional, guerrilla and experiential marketing", minutes: 40,
        goals: ["Know traditional media options", "Plan low-cost guerrilla tactics responsibly", "Design an experience"],
        beats: [
          { title: "Traditional media", say: [
              "TV, radio, print, outdoor (billboards, transit), direct mail, events and sponsorships still reach audiences digital misses and build broad awareness.",
              "Measure with promo codes, dedicated URLs or phone numbers, brand-lift surveys and sales in exposed vs unexposed regions.",
            ],
            visual: board("Traditional media", "Broad reach; measure creatively.",
              table("Traditional channels", ["channel", "strength", "measure with"], [["TV", "mass reach, emotion", "brand lift, regional tests"], ["Radio", "local, frequent", "promo codes, call tracking"], ["Print", "trusted, niche titles", "coupons, URLs"], ["Outdoor", "local visibility", "QR codes, regional sales"], ["Direct mail", "tangible, targeted", "response codes"]])),
            terms: ["outdoor advertising", "direct mail", "brand lift"] },
          { title: "Guerrilla and experiential", say: [
              "Guerrilla marketing uses surprise and creativity instead of big budgets: street art (where permitted), stunts, unusual placements. Experiential lets people interact with the brand: pop-ups, demos, workshops.",
              "Get permits and permissions, and never create real public alarm or damage — stunts that backfire make news for the wrong reasons.",
            ],
            visual: board("Low budget, high creativity", "Memorable, shareable — and responsible.",
              compare("Two approaches", ["Guerrilla", ["Surprise in public spaces", "Low cost, high creativity", "Designed to be shared", "Needs permits + judgement"]], ["Experiential", ["Hands-on brand experience", "Pop-ups, demos, workshops", "Builds deep memories", "Capture content + sign-ups"]])),
            check: quiz("What should be checked first before a street stunt?", ["The colour scheme", "Permits, safety and how the public might react", "The hashtag", "Nothing — speed matters"], 1, "Legal and safety checks prevent fines, harm and negative press.") },
        ] },
      { id: "mf-5-3", title: "Growth and product marketing", minutes: 50,
        goals: ["Use the AARRR funnel", "Describe product marketing's role", "Plan a product launch"],
        beats: [
          { title: "Growth marketing (AARRR)", say: [
              "Growth marketing runs fast experiments across the whole customer lifecycle, not just acquisition. AARRR: acquisition, activation, retention, referral, revenue.",
              "Find the leakiest stage and test there first — often activation (the first 'aha' moment) or retention.",
            ],
            visual: board("AARRR funnel", "Experiment where customers leak.",
              funnel("Pirate metrics", [["Acquisition", "visitors, sign-ups"], ["Activation", "first value moment"], ["Retention", "come back and use again"], ["Referral", "invite others"], ["Revenue", "pay, upgrade"]])),
            terms: ["growth marketing", "AARRR", "activation", "experiment"] },
          { title: "Product marketing and launches", say: [
              "Product marketers connect product, market and sales: research customers, define positioning and messaging, enable sales, and run launches.",
              "Launch plan: positioning → messaging → assets (page, demo, FAQs) → sales training → announce → measure adoption → iterate.",
            ],
            visual: board("Product launch", "Positioning first, announcements last.",
              process("Launch plan", ["Customer research", "Positioning + messaging", "Pricing + packaging", "Launch assets", "Sales + support training", "Announce", "Measure adoption"], { current: 1 })),
            check: quiz("Many users sign up but few complete setup. Which AARRR stage needs work?", ["Acquisition", "Activation", "Referral", "Revenue"], 1, "They arrived but didn't reach first value — improve onboarding.") },
        ] },
    ] },
    // ------------------------------------------------------------------------------------------------ module 6
    { id: "m6", title: "Planning, budgets and ethics", lessons: [
      { id: "mf-6-1", title: "Writing a marketing plan", minutes: 55,
        goals: ["Structure a marketing plan", "Write SMART objectives", "Build a timeline"],
        beats: [
          { title: "Plan structure", say: [
              "A plan connects everything in this course: situation analysis → objectives → STP → marketing mix → actions and timeline → budget → measurement.",
              "Keep it short enough that people use it — a few pages plus appendices.",
            ],
            visual: board("Marketing plan", "From analysis to measurement.",
              process("Plan sections", ["Executive summary", "Situation (SWOT, market)", "Objectives (SMART)", "Target + positioning", "Marketing mix", "Action plan + timeline", "Budget", "KPIs + review"], { current: 2 })),
            terms: ["marketing plan", "executive summary", "action plan"] },
          { title: "Objectives and actions", say: [
              "Each objective gets strategies and concrete actions with owners and dates — otherwise it stays a wish.",
              "Work through one example row together, then have groups write their own.",
            ],
            visual: board("From objective to action", "Sample: the neighbourhood bakery.",
              table("Plan excerpt", ["objective", "action", "owner", "by"], [["+30% weekday lunch sales", "office lunch bundle", "Maya", "Mar"], ["", "flyers to 20 offices", "Leo", "Mar"], ["200 online orders/month", "launch online ordering", "Maya", "Apr"], ["", "loyalty card online", "Leo", "May"]])),
            check: quiz("Which objective is SMART?", ["'Be the best bakery'", "'Reach 200 online orders per month by end of June'", "'Increase awareness'", "'Post more'"], 1, "Specific, measurable, time-bound — and achievable if planned.") },
        ] },
      { id: "mf-6-2", title: "Budgets and measuring return", minutes: 45,
        goals: ["Choose a budgeting method", "Compute marketing ROI", "Allocate budget across channels"],
        beats: [
          { title: "Setting the budget", say: [
              "Methods: percentage of sales (simple, but cuts spending when sales fall), competitive parity, affordable, and objective-and-task (cost out what the objectives need) — the most logical.",
              "Keep a test budget (a modest share) for new channels and ideas.",
            ],
            visual: board("Budgeting methods", "Objective-and-task links money to goals.",
              table("Methods", ["method", "logic", "weakness"], [["% of sales", "spend a fixed share", "spend falls when sales fall"], ["Competitive parity", "match competitors", "their goals aren't yours"], ["Affordable", "what's left over", "ignores opportunity"], ["Objective-and-task", "cost what goals need", "needs good estimates"]], 3)),
            terms: ["marketing budget", "objective-and-task"] },
          { title: "Marketing ROI", say: [
              "Marketing ROI = (gross profit attributable to marketing − marketing cost) ÷ marketing cost. Use gross profit, not revenue, or every campaign looks great.",
              "The program compares three campaigns with sample numbers.",
            ],
            visual: board("ROI by campaign", "Profit, not revenue.",
              py("roi", [
                ["margin = 0.45", "Gross margin: 45% of revenue is profit before marketing."],
                ["campaigns = {'Radio': (6000, 15000), 'Flyers': (800, 3200), 'Search ads': (2500, 9000)}", "name: (cost, revenue)."],
                ["for name, (cost, revenue) in campaigns.items():", ""],
                ["    profit = revenue * margin", "Gross profit generated by the campaign's sales."],
                ["    roi = (profit - cost) / cost", "Return per unit spent; negative = lost money."],
                ["    print(f'{name:<11} revenue {revenue:>6}  profit {profit:>7.0f}  ROI {roi:+.0%}')", ""],
              ])),
            check: quiz("A campaign generated revenue three times its cost. With a 30% margin, is it profitable?", ["Yes, 3× is great", "No — profit is 0.9× cost, so ROI is about −10%", "It breaks even exactly", "Can't be negative"], 1, "3 × 0.30 = 0.9 of the cost returned as profit: a small loss.") },
        ] },
      { id: "mf-6-3", title: "Ethics, law and sustainability", minutes: 40,
        goals: ["Recognise unethical practices", "Know which laws usually apply", "Market sustainability honestly"],
        beats: [
          { title: "Marketing ethics and law", say: [
              "Rules differ by country, but most cover: truthful advertising, clear pricing, data protection and consent, rules for marketing to children, comparative advertising, and disclosure of paid content.",
              "Ethics goes beyond law: would you be comfortable if customers saw exactly how you made this decision?",
            ],
            visual: board("Responsible marketing", "Legal is the minimum.",
              cmap("Responsible marketing", ["Truthful claims", "Clear pricing", "Data consent", "Protect children", "Disclose paid content", "Accessible design", "No dark patterns"])),
            terms: ["advertising standards", "data protection", "dark pattern"] },
          { title: "Sustainability claims", say: [
              "'Greenwashing' is making misleading environmental claims. Regulators increasingly require claims to be specific, substantiated and not cherry-picked.",
              "Say exactly what's true ('bottle made from 50% recycled plastic') rather than vague words ('eco-friendly').",
            ],
            visual: board("Green claims", "Specific and provable beats vague and grand.",
              compare("Environmental claims", ["Vague (risky)", ["'Eco-friendly'", "'Green' product", "'Carbon neutral' with no detail", "Nature imagery implying impact"]], ["Specific (better)", ["'Bottle from 50% recycled plastic'", "'Refill pack uses 70% less plastic than our bottle'", "Method and evidence published", "Limits stated honestly"]])),
            check: quiz("Which claim is least likely to be greenwashing?", ["'100% natural and eco'", "'Packaging made from 80% recycled cardboard (certified)'", "'Good for the planet'", "'Green choice'"], 1, "It's specific, measurable and backed by certification.") },
        ] },
    ] },
  ],
};
export default course;
