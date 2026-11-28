// Report SEO issues in generated public HTML; no network calls or paid services.
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { parse } from "parse5";
const root = path.resolve(process.argv[2] || "dist");
const domain = "https://burningtreemma.com";
const excluded = /(?:^|\/)(?:student-portal|instructor-videos|private-lesson-manager|api|waivers|[^/]+-test|[^/]+-confirmation|[^/]+-success|404)(?:\/|$)/i;
const attr = (node, key) => node.attrs?.find(a => a.name === key)?.value;
function* walk(node) {
  yield node;
  for (const child of node.childNodes ?? []) yield* walk(child);
}
const text = node => (node?.value ?? (node?.childNodes ?? []).map(text).join("")).replace(/\s+/g," ").trim();
const titles = new Map(), descriptions = new Map(), canonicals = new Map();
const issues = [];
let count = 0;
const flag = (route, issue) => issues.push(route + ": " + issue);
const duplicate = (map, value, route, label) => {
  if (!value) return;
  const key = value.trim().toLowerCase();
  if (map.has(key)) flag(route, "Duplicate " + label + " also on " + map.get(key));
  else map.set(key, route);
};
for (const file of (await readdir(root, {recursive:true})).sort()) {
  if (file !== "index.html" && !file.endsWith("/index.html")) continue;
  const route = "/" + file.slice(0, -"index.html".length);
  if (excluded.test(route)) continue;
  const document = parse(await readFile(path.join(root,file), "utf8"));
  const all = [...walk(document)];
  const head = all.find(n => n.tagName === "head");
  const main = all.find(n => n.tagName === "main");
  const headNodes = head ? [...walk(head)] : [];
  const meta = name => headNodes.find(n => n.tagName === "meta" && attr(n,"name")?.toLowerCase() === name);
  if (/noindex/i.test(attr(meta("robots") ?? {}, "content") || "")) continue;
  if (headNodes.some(n => n.tagName === "meta" && attr(n,"http-equiv")?.toLowerCase() === "refresh")) continue;
  count++;
  const title = text(headNodes.find(n => n.tagName === "title"));
  const description = attr(meta("description") ?? {}, "content")?.trim() || "";
  const canonicalLinks = headNodes.filter(n => n.tagName === "link" && attr(n,"rel") === "canonical");
  const canonical = attr(canonicalLinks[0] ?? {}, "href");
  if (!title) flag(route, "Missing page title");
  if (!description) flag(route, "Missing meta description");
  if (title.length > 75) flag(route, "Review long page title (" + title.length + " characters)");
  if (description.length > 175) flag(route, "Review long meta description (" + description.length + " characters)");
  duplicate(titles,title,route,"title");
  duplicate(descriptions,description,route,"description");
  if (canonicalLinks.length !== 1 || !canonical) flag(route,"Expected one canonical URL");
  else {
    try {
      const url = new URL(canonical);
      const normalized = value => value.replace(/\/+$/,"") || "/";
      if (url.origin !== domain || normalized(url.pathname) !== normalized(route) || url.search || url.hash) flag(route,"Canonical does not match public page: " + canonical);
      duplicate(canonicals,url.origin+normalized(url.pathname),route,"canonical URL");
    } catch { flag(route,"Invalid canonical URL"); }
  }
  const visible = main ? [...walk(main)] : all;
  const h1 = visible.filter(n => n.tagName === "h1");
  if (h1.length !== 1 || !text(h1[0])) flag(route,"Review main H1 count: " + h1.length);
  const missingAlt = visible.filter(n => n.tagName === "img" && attr(n,"alt") === undefined).length;
  if (missingAlt) flag(route,missingAlt+" content images missing an alt attribute");
  for (const n of all.filter(n => n.tagName === "script" && attr(n,"type") === "application/ld+json")) {
    try { JSON.parse((n.childNodes ?? []).map(c=>c.value || "").join("")); }
    catch { flag(route,"Invalid JSON-LD structured data"); }
  }
}
console.log("SEO audit: "+count+" indexable static pages; "+issues.length+" findings.");
for (const issue of issues) console.warn("SEO: "+issue);
if (!count) console.warn("SEO: No public pages found; verify build output directory.");
// Advisory initially: do not block deployment until existing findings have been reviewed.
