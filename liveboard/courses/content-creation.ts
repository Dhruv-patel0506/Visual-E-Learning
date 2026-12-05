import { board, cmap, code, compare, flow, funnel, process, quiz, table, tree, type Course } from "./kit.ts";

const py = (id: string, lines: [string, string][]) => code(`cc/${id}`, "python", lines);
const show = (id: string, language: string, lines: [string, string][]) => code(`cc/${id}`, language, lines, { run: false });

// Platform features, algorithms and payout rules change constantly; the course teaches durable principles and how
// to read your own analytics, and asks learners to check each platform's current rules.
const course: Course = {
  id: "content-creation",
  title: "Content Creation: ideas, production, growth and income",
  category: "Content & media",
  level: "Beginner to intermediate",
  hours: 32,
  blurb: "Find your audience, turn ideas into scripts with strong hooks, shoot and edit on a budget, write for the web, publish consistently, read analytics and build income ethically.",
  audience: "aspiring creators, educators, small businesses and marketers making video, audio, social or written content",
  outcomes: [
    "Define an audience, content pillars and a platform strategy",
    "Generate, validate and script ideas with hooks and story structure",
    "Produce good video and audio with simple gear, and edit efficiently",
    "Write skimmable, search-friendly articles and newsletters",
    "Repurpose content and read analytics to decide what to make next",
    "Monetise through several streams while respecting disclosure and copyright rules",
  ],
  tools: ["Phone or camera", "A microphone", "Free/low-cost editor", "Design tool for thumbnails", "Platform analytics", "Content calendar"],
  modules: [
    // ------------------------------------------------------------------------------------------------ module 1
    { id: "m1", title: "Creator foundations", lessons: [
      { id: "cc-1-1", title: "Audience, niche and content pillars", minutes: 45,
        goals: ["Describe a specific audience", "Choose 3–5 content pillars", "Write a channel promise"],
        beats: [
          { title: "Who is it for?", say: [
              "Content for 'everyone' reaches no one. Describe one real viewer: their situation, goal, problem, and where they spend time online.",
              "Talk to 5 people from that audience. Note the exact words they use — those become your titles and hooks.",
            ],
            visual: board("Audience profile", "One clear viewer makes every decision easier.",
              table("Example: 'first-job finance'", ["question", "answer"], [["Who?", "22–28, first full-time job"], ["Goal?", "feel in control of money"], ["Problem?", "salary disappears by month end"], ["Where online?", "short video, podcasts"], ["Words they use", "'adulting', 'paycheck to paycheck'"], ["What they avoid", "jargon, lectures"]])),
            terms: ["target audience", "persona", "niche"] },
          { title: "Content pillars", say: [
              "Pillars are 3–5 recurring themes your channel always returns to. They make you recognisable and make ideas easier to find.",
              "Mix types: educational (teach), inspirational (stories), entertaining, community (Q&A), and behind-the-scenes.",
            ],
            visual: board("Content pillars", "Recurring themes for the first-job finance channel.",
              cmap("First-job finance", ["Budgeting basics", "Saving + emergency fund", "Paycheck explained", "Money mistakes stories", "Viewer Q&A", "Tools I use"])),
            check: quiz("Why define content pillars?", ["To post about anything trending", "So viewers know what to expect and ideas are easier to generate", "Platforms require them", "To avoid analytics"], 1,
              "Consistency in themes builds recognition and trust; pillars also turn the blank page into categories to fill.") },
          { title: "The channel promise", say: [
              "One sentence: 'Every week, I help [audience] [achieve outcome] through [format].'",
              "Put it in your bio and channel banner. If a video idea doesn't fit the promise, it probably belongs elsewhere.",
            ],
            visual: board("Channel promise", "Audience + outcome + format + rhythm.",
              process("Write your promise", ["Audience", "Outcome they want", "Your format", "Posting rhythm", "One sentence", "Bio + banner"], { current: 4 })),
            terms: ["value proposition", "bio"] },
        ] },
      { id: "cc-1-2", title: "Platforms and formats", minutes: 45,
        goals: ["Match formats to goals", "Choose a home platform", "Compare short and long form"],
        beats: [
          { title: "Formats and what they're good at", say: [
              "Short video is strong for discovery; long video and podcasts build depth and trust; articles and newsletters are searchable and owned.",
              "Pick one home platform to master first, then add one distribution platform. Check each platform's current features and rules.",
            ],
            visual: board("Formats", "Each format has a different job.",
              table("Format → strength", ["format", "strength", "cost to make"], [["Short video", "discovery and reach", "low–medium"], ["Long video", "depth, trust, search", "high"], ["Podcast", "loyalty, commutes", "medium"], ["Blog / article", "search traffic, reference", "medium"], ["Newsletter", "owned audience", "low–medium"], ["Carousel / images", "saves and shares", "low"], ["Live stream", "community, real time", "low prep, high energy"]])),
            terms: ["short-form", "long-form", "owned media"] },
          { title: "Rented vs owned audience", say: [
              "Followers on a social platform are 'rented' — the platform controls who sees your posts and can change rules overnight.",
              "An email list or website is 'owned'. Invite your best viewers to join it from day one.",
            ],
            visual: board("Rented vs owned", "Build on platforms; keep a home you control.",
              compare("Your audience", ["Social followers", ["Fast discovery", "Algorithm decides reach", "Rules can change suddenly", "Hard to export contacts"]], ["Email list / website", ["Slower to grow", "You reach everyone who opted in", "Portable between tools", "Must follow consent rules"]])),
            check: quiz("A platform changes its algorithm and your views drop 70%. Which asset protects you most?", ["More hashtags", "An email list you own", "A new logo", "Posting more often at night"], 1,
              "An owned list lets you reach your audience directly, regardless of platform changes.") },
        ] },
    ] },
    // ------------------------------------------------------------------------------------------------ module 2
    { id: "m2", title: "Ideas, hooks and scripts", lessons: [
      { id: "cc-2-1", title: "Finding and validating ideas", minutes: 45,
        goals: ["Generate ideas systematically", "Validate demand before producing", "Keep an idea bank"],
        beats: [
          { title: "Idea sources", say: [
              "Best sources: audience questions (comments, DMs, forums), search suggestions, your own mistakes and lessons, and gaps in popular content.",
              "Capture every idea in one place — a spreadsheet or notes app with title, pillar and source.",
            ],
            visual: board("Where ideas come from", "Never start from a blank page.",
              cmap("Idea sources", ["Audience questions", "Search suggestions", "Comments on others' posts", "Your mistakes", "Trends (if on-brand)", "Before/after stories", "Myths to bust", "Tools + reviews"])),
            terms: ["idea bank", "search intent"] },
          { title: "Validate before you produce", say: [
              "Filter ideas: does the audience want it, does it fit a pillar, can you make it better than what exists, and is it worth the effort?",
              "Test cheaply: a short post or poll before a long video; a tweet-length version before a full article.",
            ],
            visual: board("Idea filter", "Only the strongest ideas get full production.",
              funnel("From idea to production", [["All ideas", "idea bank"], ["Audience wants it", "questions, searches"], ["Fits a pillar", "on-brand"], ["You can do it better", "angle, depth, story"], ["Tested small", "poll or short post"], ["Full production", "script + shoot"]])),
            check: quiz("You have 30 ideas and time for 4 videos this month. First step?", ["Make the 4 you like most", "Score each idea on demand, fit and effort, then test the top ones small", "Pick randomly", "Follow whatever is trending"], 1,
              "A quick score plus a cheap test makes it far likelier your production time goes to ideas people want.") },
        ] },
      { id: "cc-2-2", title: "Hooks and story structure", minutes: 50,
        goals: ["Write hooks for the first seconds", "Structure content as a story", "End with a clear call to action"],
        beats: [
          { title: "The hook", say: [
              "The first seconds decide whether someone stays. State the payoff, create a question, or show the result first.",
              "Match the hook to the title and thumbnail — if the content doesn't deliver what the hook promised, viewers leave and trust drops.",
            ],
            visual: board("Hook patterns", "Earn the next 30 seconds.",
              table("Hook types", ["type", "example"], [["Result first", "This budget saved me a month's rent"], ["Question", "Why is your salary gone by the 20th?"], ["Mistake", "I lost money doing this — don't"], ["Bold claim (true!)", "You only need 3 budget categories"], ["Story start", "My first paycheck: I had 4 days left"]])),
            terms: ["hook", "retention", "clickbait"] },
          { title: "Story structure", say: [
              "Even a tutorial is a story: a person with a problem, an obstacle, a turning point, and a result.",
              "Use open loops ('in a minute I'll show the mistake that cost me most') to keep attention, and close every loop you open.",
            ],
            visual: board("Story arc for a 5-minute video", "Problem → struggle → turning point → result → next step.",
              process("Video structure", ["Hook (payoff)", "Context: the problem", "Struggle / mistakes", "Turning point", "Steps that worked", "Result", "Call to action"], { current: 0 })),
            check: quiz("Your title promises '3 budget categories' but the video talks about investing for 4 minutes first. Likely effect?", ["Higher retention", "Viewers feel misled and leave early", "No effect", "More likes"], 1,
              "Deliver the promise quickly. A mismatch between promise and content is the fastest way to lose viewers.") },
          { title: "Calls to action", say: [
              "One clear CTA per piece: subscribe, comment an answer, join the newsletter, watch the next video.",
              "Give a reason: 'Comment your biggest money worry — I'll answer the top 3 next week.'",
            ],
            visual: board("CTA examples", "Specific, single, with a reason.",
              compare("Calls to action", ["Weak", ["'Like and subscribe!'", "Three asks at once", "At the very end only", "No reason given"]], ["Strong", ["'Comment your worry; I'll answer the top 3'", "One ask", "Placed after a value moment", "Tells them what they get"]])),
            terms: ["CTA", "engagement"] },
        ] },
      { id: "cc-2-3", title: "Writing scripts and outlines", minutes: 45,
        goals: ["Write a two-column script", "Write for the ear", "Prepare B-roll and on-screen text"],
        beats: [
          { title: "A two-column script", say: [
              "Left: what's on screen (shots, B-roll, text). Right: what's said. It keeps visuals and words in sync and speeds editing.",
              "Write how you talk: short sentences, contractions, one idea per sentence. Read it aloud and cut anything you stumble on.",
            ],
            visual: board("Script format", "Visuals and words, side by side.",
              show("script", "text", [
                ["[0:00] FACE CAM, close | \"Your salary's gone by the 20th? Here's the fix.\"", "Hook: the payoff in one line."],
                ["[0:04] TEXT: 3 categories | \"You only need three budget categories.\"", "On-screen text reinforces the key point."],
                ["[0:10] B-ROLL: phone banking | \"First, needs: rent, bills, groceries.\"", "B-roll keeps the eye busy and hides cuts."],
                ["[0:22] SCREEN: spreadsheet | \"Second, wants. Third, future you.\"", "Screen recording for the practical part."],
                ["[0:40] FACE CAM, wide | \"Here's what happened to my rent month…\"", "Story beat: personal and specific."],
                ["[1:30] END SCREEN | \"Comment your worry — top 3 answered next week.\"", "One CTA with a reason."],
              ])),
            terms: ["script", "B-roll", "end screen"] },
          { title: "Outline or full script?", say: [
              "Full scripts suit tutorials and tight short videos. Bullet outlines suit conversations, podcasts and vlogs where you sound more natural.",
              "Either way, write the hook and the CTA word for word.",
            ],
            visual: board("Choosing a method", "Plan the start and end word for word.",
              table("Script style", ["style", "best for"], [["Word-for-word", "tutorials, ads, shorts"], ["Bullet outline", "podcasts, vlogs, live"], ["Hybrid", "hook + CTA scripted, middle bullets"]], 2)),
            check: quiz("Which part should always be written word for word?", ["The whole podcast", "The hook and the call to action", "Nothing", "Only the title"], 1, "The first and last seconds matter most for retention and action.") },
        ] },
    ] },
    // ------------------------------------------------------------------------------------------------ module 3
    { id: "m3", title: "Production", lessons: [
      { id: "cc-3-1", title: "Camera, light and sound on a budget", minutes: 50,
        goals: ["Prioritise audio", "Light a face with one window or lamp", "Frame shots well"],
        beats: [
          { title: "What matters most", say: [
              "Viewers forgive average video far more than bad audio. Put money into a microphone before a camera.",
              "A modern phone is enough to start. Clean the lens, shoot in good light, lock exposure and focus.",
            ],
            visual: board("Where to spend first", "Audio → light → stability → camera.",
              process("Upgrade order", ["Microphone", "Light (window or lamp)", "Tripod / stable mount", "Quiet room + soft furnishings", "Better camera"], { current: 0 })),
            terms: ["lavalier mic", "exposure", "white balance"] },
          { title: "Light and framing", say: [
              "Face a window or put a soft light slightly to one side at eye level; avoid strong light behind you.",
              "Rule of thirds: eyes on the upper third line, some space in the direction you look. Camera at eye level.",
              "Record 10 seconds and check sound and light before recording the whole thing.",
            ],
            visual: board("Simple setup", "One soft key light and a clean background.",
              table("Checklist before recording", ["check", "why"], [["Lens cleaned", "sharp, no haze"], ["Light facing you", "no dark face"], ["Background tidy", "fewer distractions"], ["Mic close to mouth", "clear, less echo"], ["Phone on silent", "no interruptions"], ["10-second test", "catch problems early"]])),
            check: quiz("Your budget allows one purchase. Which usually improves a talking-head video most?", ["A 4K camera", "A decent microphone", "A ring of RGB lights", "A new phone case"], 1, "Clear audio has the biggest effect on whether people keep watching.") },
        ] },
      { id: "cc-3-2", title: "Editing and thumbnails", minutes: 50,
        goals: ["Edit in efficient passes", "Pace for retention", "Design thumbnails that read at small size"],
        beats: [
          { title: "Editing in passes", say: [
              "Pass 1: assemble and cut mistakes and silences. Pass 2: tighten pacing. Pass 3: B-roll, text, music. Pass 4: sound levels and colour. Pass 5: captions and export.",
              "Doing one job per pass is faster than perfecting each second in order.",
            ],
            visual: board("Editing workflow", "One job per pass.",
              process("Edit passes", ["Rough cut", "Tighten pacing", "B-roll + text", "Music + sound mix", "Colour", "Captions", "Export + check"], { current: 1 })),
            terms: ["rough cut", "jump cut", "captions"] },
          { title: "Thumbnails and titles", say: [
              "Thumbnails are seen tiny on phones. One subject, high contrast, three words or fewer, an emotion or a clear result.",
              "Title and thumbnail should work together without repeating each other. Make two or three versions and compare in your analytics if your platform supports testing.",
            ],
            visual: board("Thumbnail principles", "Readable at the size of a stamp.",
              cmap("Good thumbnail", ["One clear subject", "High contrast", "≤ 3 words", "Visible emotion", "Matches the title", "Readable when tiny", "Consistent style"])),
            check: quiz("Your thumbnail has a 12-word sentence. Likely problem?", ["None", "Unreadable on phones and competes with the title", "Too colourful", "Too short"], 1, "Most viewers see thumbnails very small. A few big words plus a strong image work better.") },
          { title: "Accessibility", say: [
              "Add captions (accurate, not just auto-generated) — many people watch without sound, and some can't hear.",
              "Describe important visuals aloud, use readable fonts and enough colour contrast, and add alt text to images.",
            ],
            visual: board("Accessible content", "More people can enjoy it — and it helps search.",
              table("Do this", ["practice", "who it helps"], [["Accurate captions", "deaf viewers, sound-off viewing"], ["Say what's on screen", "blind and low-vision viewers"], ["High-contrast text", "everyone on small screens"], ["Alt text on images", "screen-reader users, search"], ["No rapid flashing", "people with photosensitivity"]])),
            terms: ["captions", "alt text", "accessibility"] },
        ] },
      { id: "cc-3-3", title: "Writing for the web and newsletters", minutes: 45,
        goals: ["Structure skimmable articles", "Apply basic on-page SEO", "Write a newsletter people open"],
        beats: [
          { title: "Skimmable articles", say: [
              "Online readers scan. Lead with the answer, then explain. Use descriptive headings, short paragraphs, lists and examples.",
              "One search intent per article: the reader came with a question — answer it better than anyone.",
            ],
            visual: board("Article outline", "The answer first, then depth.",
              show("article", "markdown", [
                ["# How to make a budget on your first salary (3 categories)", "Title with the main keyword and a specific promise."],
                ["Short answer: split take-home pay into needs, wants and future.", "Answer in the first lines for skimmers."],
                ["## 1. List your needs", "Descriptive H2s act as a table of contents."],
                ["## 2. Cap your wants", ""],
                ["## 3. Pay future you first", ""],
                ["## Example: a real month", "A worked example builds trust."],
                ["## Common mistakes", "Answers the follow-up questions."],
                ["**Next:** get the free budget template (newsletter sign-up)", "One clear call to action."],
              ])),
            terms: ["search intent", "heading structure", "skimmability"] },
          { title: "Newsletters", say: [
              "A newsletter is a promise in someone's inbox: a clear topic and rhythm, a subject line that says what's inside, and one main idea per issue.",
              "Only email people who opted in, and make unsubscribing easy — it's a legal requirement in many countries and good practice everywhere.",
            ],
            visual: board("Newsletter issue", "Predictable, valuable, short.",
              process("Newsletter anatomy", ["Specific subject line", "Personal opener", "One main idea", "One example or story", "One link or resource", "One CTA", "Unsubscribe link"], { current: 2 })),
            check: quiz("Which subject line is best for a finance newsletter?", ["'Newsletter #14'", "'The 3-category budget (template inside)'", "'Hello!!!'", "'Important update'"], 1, "It tells the reader what's inside and why to open it.") },
        ] },
    ] },
    // ------------------------------------------------------------------------------------------------ module 4
    { id: "m4", title: "Publishing, repurposing and analytics", lessons: [
      { id: "cc-4-1", title: "Consistency and repurposing", minutes: 45,
        goals: ["Plan a realistic content calendar", "Repurpose one pillar piece into many", "Batch production"],
        beats: [
          { title: "One piece, many formats", say: [
              "Create one deep 'pillar' piece (a long video or article), then cut and adapt it for each platform: clips, carousels, a newsletter, quote graphics.",
              "Adapt, don't copy-paste: each platform has its own length, aspect ratio and style.",
            ],
            visual: board("Repurposing tree", "One long video becomes a week of content.",
              tree("Repurpose", [["v", "Long video"], ["c", "Short clips", "v"], ["a", "Blog post", "v"], ["n", "Newsletter", "v"], ["k", "Carousel", "v"], ["c1", "Clip: the hook", "c"], ["c2", "Clip: mistake", "c"], ["c3", "Clip: result", "c"], ["a1", "SEO article", "a"], ["k1", "5 key steps", "k"]])),
            terms: ["repurposing", "pillar content", "aspect ratio"] },
          { title: "A calendar you can keep", say: [
              "Consistency beats intensity. Choose a rhythm you can sustain for 6 months, then improve quality inside that rhythm.",
              "Batch: script several pieces in one session, film in another, edit in another. Keep a buffer of finished pieces for busy weeks.",
            ],
            visual: board("Weekly rhythm", "Batch similar work together.",
              table("Example production week", ["day", "task"], [["Monday", "research + 3 scripts"], ["Tuesday", "film 3 pieces"], ["Wednesday", "edit piece 1"], ["Thursday", "edit 2 + 3, thumbnails"], ["Friday", "publish, repurpose, reply to comments"]])),
            check: quiz("You can sustainably make one good video a week. A friend says post daily. Best choice?", ["Post daily, quality drops", "Keep a weekly rhythm and repurpose into short daily clips", "Stop posting", "Post randomly"], 1, "Repurposing gives daily presence without sacrificing the quality of the main piece.") },
        ] },
      { id: "cc-4-2", title: "Reading your analytics", minutes: 55,
        goals: ["Compute click-through, retention and engagement rates", "Diagnose what's wrong with a weak piece", "Decide what to make next"],
        beats: [
          { title: "The content funnel", say: [
              "Each step has its own metric: impressions → clicks (click-through rate) → watch time (retention) → actions (likes, comments, shares, follows).",
              "A weak step tells you what to fix: low CTR → title/thumbnail; low retention → hook or pacing; low actions → CTA or value.",
            ],
            visual: board("Where viewers drop off", "Fix the weakest step first.",
              funnel("Content funnel", [["Impressions", "shown in feeds or search"], ["Clicks", "CTR = clicks ÷ impressions"], ["Watched", "retention = avg viewed ÷ length"], ["Engaged", "likes, comments, shares"], ["Followed", "new subscribers / sign-ups"]])),
            terms: ["impressions", "CTR", "retention", "engagement rate"] },
          { title: "Compute it yourself", say: [
              "Platform dashboards show these numbers, but computing them yourself on an export makes them comparable across platforms.",
              "This sample data (made up for teaching) has three videos. Read the output and diagnose each one.",
              "Reading it: 'My money mistakes' keeps and engages viewers best but few click — improve its title and thumbnail. 'Budget in 3 steps' is healthy all round.",
            ],
            visual: board("Diagnosing three videos", "Which step is weak in each?",
              py("metrics", [
                ["videos = [  # title, impressions, clicks, avg seconds viewed, length, likes+comments", "Sample data, as from an analytics export."],
                ["    ('Budget in 3 steps', 20000, 1400, 210, 420, 95),", ""],
                ["    ('My money mistakes', 18000, 450, 300, 480, 60),", ""],
                ["    ('Salary explained', 25000, 1500, 70, 540, 30),", ""],
                ["]", ""],
                ["for title, imp, clicks, viewed, length, actions in videos:", "Unpack each row."],
                ["    ctr = clicks / imp", "Did the title/thumbnail win the click?"],
                ["    retention = viewed / length", "Did the content keep them?"],
                ["    engagement = actions / clicks", "Did viewers respond?"],
                ["    print(f'{title:<18} CTR {ctr:5.1%}  kept {retention:4.0%}  engaged {engagement:4.1%}')", "% formatting multiplies by 100; 'kept' is retention."],
              ])),
            check: quiz("'Salary explained' has a good CTR but low retention. What should you fix first?", ["Thumbnail", "The hook and pacing in the first minute", "Posting time", "Hashtags"], 1,
              "People clicked (packaging works) but left early — the opening didn't deliver on the promise quickly enough.") },
          { title: "Turning data into decisions", say: [
              "Compare a piece to your own average, not to famous creators. Look for patterns across 10+ pieces before drawing conclusions.",
              "Keep a simple log: idea, pillar, hook type, CTR, retention, notes. Make more of what works; change one variable at a time.",
            ],
            visual: board("Analytics loop", "Measure, learn, change one thing.",
              process("Improve with data", ["Publish", "Wait for enough data", "Compare to your average", "Find the weak step", "Change one variable", "Publish again"], { current: 3 })),
            terms: ["baseline", "experiment", "sample size"] },
        ] },
    ] },
    // ------------------------------------------------------------------------------------------------ module 5
    { id: "m5", title: "Monetisation, rights and sustainability", lessons: [
      { id: "cc-5-1", title: "Ways creators earn", minutes: 45,
        goals: ["Compare income streams", "Price a sponsorship", "Avoid dependence on one source"],
        beats: [
          { title: "Income streams", say: [
              "Common streams: platform ad revenue share (eligibility rules vary), sponsorships, affiliate links, digital products, memberships, services (coaching, consulting) and licensing.",
              "Several smaller streams are safer than one big one that a single policy change can remove.",
            ],
            visual: board("Creator income streams", "Diversify; own at least one.",
              table("Streams compared", ["stream", "you control", "needs"], [["Platform ads", "low", "eligibility + views"], ["Sponsorships", "medium", "engaged niche audience"], ["Affiliate links", "medium", "trust + relevant products"], ["Digital products", "high", "an audience problem to solve"], ["Memberships", "high", "regular bonus value"], ["Services", "high", "expertise + time"]])),
            terms: ["sponsorship", "affiliate", "membership", "digital product"] },
          { title: "Working with brands", say: [
              "A media kit lists audience (who, where), typical reach and engagement from your analytics, past partners, formats and rates.",
              "Contract basics: deliverables, deadlines, approval rounds, usage rights (can the brand reuse your content, for how long), exclusivity and payment terms.",
              "Only promote products you'd recommend anyway — your audience's trust is the asset.",
            ],
            visual: board("A brand deal", "From pitch to payment.",
              process("Sponsorship flow", ["Media kit", "Pitch or inbound", "Brief + rates", "Contract (usage rights!)", "Script approval", "Publish with disclosure", "Report results + invoice"], { current: 3 })),
            check: quiz("A brand wants to run your video as an ad for a year. What should the contract specify?", ["Nothing extra", "Usage rights: where, how long, and an extra fee", "Only the posting date", "Your favourite colour"], 1,
              "Paid usage rights are a separate value from your own post; define scope, duration and price.") },
        ] },
      { id: "cc-5-2", title: "Disclosure, copyright and ethics", minutes: 40,
        goals: ["Disclose paid partnerships", "Use music and footage legally", "Handle comments and wellbeing"],
        beats: [
          { title: "Disclosure", say: [
              "Most countries require clear disclosure of paid or gifted promotions and affiliate links, and platforms have their own labels. Look up the advertising authority's rules where you and your audience are.",
              "Disclose clearly and early — at the start of the video and near the link — not hidden in a hashtag pile.",
            ],
            visual: board("Disclose clearly", "If you got something, say so up front.",
              flow("Do I need to disclose?", [["s", "Promoting a brand/product", "start"], ["q1", "Paid, gifted or affiliate link?", "decision"], ["no", "No disclosure needed", "end"], ["yes", "Disclose at the start + near links"], ["lab", "Use the platform's paid label too", "end"]],
                [["s", "q1"], ["q1", "no", "no"], ["q1", "yes", "yes"], ["yes", "lab"]])),
            terms: ["disclosure", "paid partnership", "affiliate link"] },
          { title: "Copyright basics", say: [
              "Music, clips, images and fonts are usually protected. Use content you created, licensed stock, royalty-free libraries with clear licences, or get written permission.",
              "'Fair use' / 'fair dealing' exceptions exist in some countries but are narrow and decided case by case — don't rely on them without advice.",
              "Credit sources and keep licence records for everything you use.",
            ],
            visual: board("Using others' work", "Licensed, created, or permitted.",
              compare("Music in your video", ["Risky", ["Popular song 'just 10 seconds'", "Clips from films or TV", "Images from a search engine", "'No copyright intended' notes"]], ["Safe", ["Your own recordings", "Licensed stock music", "Platform's audio library (per its terms)", "Written permission, kept on file"]])),
            check: quiz("Writing 'no copyright infringement intended' under a video with a copyrighted song…", ["Makes it legal", "Has no legal effect — you still need a licence or permission", "Works if under 30 seconds", "Only matters for live streams"], 1, "Intent doesn't grant rights. Use licensed or original audio.") },
          { title: "Community and wellbeing", say: [
              "Set comment rules, use moderation tools and filters, and don't feed trolls. Respond to genuine criticism thoughtfully.",
              "Protect your privacy (no home address, routine or children's details without care) and schedule breaks — creator burnout is common.",
            ],
            visual: board("Sustainable creating", "Protect your community and yourself.",
              cmap("Healthy creator habits", ["Clear community rules", "Moderation filters", "Privacy boundaries", "Planned breaks", "Content buffer", "Peer support", "Separate work phone/email"])),
            terms: ["moderation", "burnout", "privacy"] },
        ] },
    ] },
  ],
};
export default course;
