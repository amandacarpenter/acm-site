import sanitize from "sanitize-html";
import { kbDb, type KbArticle } from "./kb";

const escape = (text: string) => text.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;");
const guides = "/accessibility-guides";
const link = (item: KbArticle) =>
  '<li><a href="' + guides + '/articles/' + encodeURIComponent(item.id) + '">' + escape(item.title) + '</a></li>';

// Use the same public content as the client, including post-build edits.
export function guideHtml(route: string) {
  if (route === guides) {
    return '<main class="max-w-3xl mx-auto p-6"><a href="/">Remedy508</a><h1>How-To Guides &amp; Tips</h1>' +
      kbDb.getSections().map(s => '<section><h2>' + escape(s.section_name) +
        '</h2><ul>' + s.articles.map(link).join("") + '</ul></section>').join("") + '</main>';
  }
  const match = /^\/accessibility-guides\/articles\/([a-z0-9-]+)$/.exec(route);
  if (!match) return;
  const item = kbDb.getById(match[1]);
  if (!item) return;
  const related = item.related_ids.map(id => kbDb.getById(id))
    .filter((a): a is KbArticle => !!a).map(link).join("");
  return '<main class="max-w-3xl mx-auto p-6"><a href="/accessibility-guides">All guides</a><article>' +
    '<h1>' + escape(item.title) + '</h1><p>' + escape(item.summary) + '</p>' +
    sanitize(item.transcript || "", {allowedTags: [...sanitize.defaults.allowedTags,"img"],
      allowedAttributes: {...sanitize.defaults.allowedAttributes, th:["scope","colspan","rowspan"]}}) +
    '</article>' + (related ? '<h2>Related articles</h2><ul>' + related + '</ul>' : '') + '</main>';
}
