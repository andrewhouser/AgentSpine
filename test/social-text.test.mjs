/**
 * The Bluesky and Threads text rule (src/social/text.ts): what an Instagram caption becomes on
 * each platform, the limits, and Bluesky's facets with their UTF-8 byte offsets.
 *
 * Run with `node test/social-text.test.mjs`.
 */
import { SHOW_HOST, SHOW_NAME, checker } from "./instagram-fixtures.mjs";

// Before the import: config.ts reads it once. The suite needs no other isolation (text.ts touches nothing).
// A folder with no settings files, so this machine's settings/social.json cannot win over the variables below.
process.env.SETTINGS_DIR = "/nonexistent/agentspine-social-text-settings";
process.env.SOCIAL_SHOW_HOST = SHOW_HOST;
process.env.SOCIAL_SHOW_NAME = SHOW_NAME;

const { blueskyFacets, deriveAlt, deriveText, graphemes, linksIn, splitCaption, threadsLength } = await import("../src/social/text.ts");
const { check, done } = checker(70);

const CAPTION = "Tomorrow night. 7 PM Eastern / midnight London.\n\nSet is coming together. NightOwl.test. Link in bio.\n\n#breaks #housemusic #bassmusic #djlivestream #djlife";

console.log("\nSPLITTING AN INSTAGRAM CAPTION");
const split = splitCaption(CAPTION);
check("the hashtag line is taken off the body", split.body, "Tomorrow night. 7 PM Eastern / midnight London.\n\nSet is coming together. NightOwl.test.");
check("and its tags kept in order", split.tags, ["#breaks", "#housemusic", "#bassmusic", "#djlivestream", "#djlife"]);
check("a caption with no tag line keeps all its text", splitCaption("Just words.\n\nMore words.").body, "Just words.\n\nMore words.");
check("a lone 'Link in bio.' paragraph disappears", splitCaption("Hi.\n\nLink in bio.\n\n#a").body, "Hi.");

console.log("\nPER PLATFORM");
const bsky = deriveText("bluesky", CAPTION);
check("Bluesky keeps up to three tags when they fit", bsky.text.endsWith("\n\n#breaks #housemusic #bassmusic"), true);
check("and has no problems", bsky.problems, []);
const th = deriveText("threads", CAPTION);
check("Threads carries no hashtags", /#/.test(th.text), false);
check("Threads keeps the body", th.text, split.body);
const long = `${"word ".repeat(70).trim()}\n\n#a #b`;
check("a Bluesky body over 300 graphemes is a problem that names the fix", deriveText("bluesky", long).problems[0]?.includes('give the kit post its own "bluesky" text'), true);
check("tags are dropped before the body is: none added past the limit", deriveText("bluesky", `${"x".repeat(296)}\n\n#abc`).text, "x".repeat(296));
check("the kit's own bluesky text wins, used as written", deriveText("bluesky", CAPTION, "  Own words.  ").text, "Own words.");
check("an empty override falls back to the rule", deriveText("threads", CAPTION, "  ").text, split.body);

console.log("\nCOUNTING");
check("graphemes count a family emoji as one", graphemes("a👨‍👩‍👧b"), 3);
check("Threads counts an emoji as its UTF-8 bytes", threadsLength("a🎧"), 5);

console.log("\nALT TEXT");
check("alt text is made from the first paragraph", deriveAlt(CAPTION), "Night Owl Radio poster. Tomorrow night. 7 PM Eastern / midnight London.");
check("the kit's own alt wins", deriveAlt(CAPTION, "A speaker."), "A speaker.");

console.log("\nBLUESKY FACETS");
const text = "Live 🎧 at NightOwl.test/archive now. #breaks";
const facets = blueskyFacets(text);
const bytes = Buffer.from(text, "utf8");
const slice = (f, b = bytes) => b.subarray(f.index.byteStart, f.index.byteEnd).toString("utf8");
check("one link and one tag", facets.map((f) => f.features[0].$type), ["app.bsky.richtext.facet#link", "app.bsky.richtext.facet#tag"]);
check("the link's byte range covers the site name after an emoji", slice(facets[0]), "NightOwl.test/archive");
check("the link carries the platform's source tag", facets[0].features[0].uri, "https://nightowl.test/archive?src=bluesky");
check("the tag's range covers '#breaks' and the tag drops the '#'", [slice(facets[1]), facets[1].features[0].tag], ["#breaks", "breaks"]);
check("a sentence-ending dot is not part of the link", slice(blueskyFacets("Go to NightOwl.test.")[0], Buffer.from("Go to NightOwl.test.")), "NightOwl.test");
check("an email-like or URL-embedded mention is not linked twice", blueskyFacets("mail@nightowl.test or https://x.test/nightowl.test").length, 0);
check("a subdomain of the site is linked too", blueskyFacets("Free for Mac. app.nightowl.test")[0]?.features[0].uri, "https://app.nightowl.test/?src=bluesky");
check("the approval card lists the same links", linksIn(text, "threads"), ["https://nightowl.test/archive?src=threads"]);

done();
