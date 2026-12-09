import { type Annotation, readOutline } from "../core/index.js";
import { VIEWER_CSS } from "./styles.js";

const LABEL_LENGTH = 80;
const clip = (text: string) => (text.length > LABEL_LENGTH ? `${text.slice(0, LABEL_LENGTH)}…` : text);

/** What a mark says in a list: the words it covers, the text of a box, or "Drawing". */
function describe(item: Annotation) {
  if (item.kind === "highlight") return { title: clip(item.quote), detail: item.comment };
  if (item.kind === "text") return { title: clip(item.text), detail: "Text" };
  return { title: "Drawing", detail: undefined };
}

/** Every mark on the artefact, in the order it was made. Choosing one scrolls the page to it. */
export function AnnotationList({
  items,
  detached = [],
  onReveal,
}: {
  items: Annotation[];
  detached?: string[];
  onReveal: (id: string) => void;
}) {
  return (
    <>
      <style>{VIEWER_CSS}</style>
      {items.length === 0 ? (
        <p className="av-empty">No annotations yet.</p>
      ) : (
        <ul className="av-list">
          {items.map((item) => {
            const { title, detail } = describe(item);
            const lost = detached.includes(item.id);
            return (
              <li key={item.id} className={lost ? "av-detached" : undefined}>
                <button type="button" onClick={() => onReveal(item.id)}>
                  {title}
                  {detail ? <small>{detail}</small> : null}
                  {lost ? <small>Not found on the page</small> : null}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}

/** The page's headings. Choosing one scrolls to it. */
export function ArtefactOutline({ html, onGoTo }: { html: string; onGoTo: (heading: number) => void }) {
  const headings = readOutline(html);
  return (
    <>
      <style>{VIEWER_CSS}</style>
      {headings.length === 0 ? (
        <p className="av-empty">No headings.</p>
      ) : (
        <ul className="av-outline">
          {headings.map((heading, index) => (
            // Position is the identity: headings repeat, and the frame counts them by place.
            // biome-ignore lint/suspicious/noArrayIndexKey: see above
            <li key={index} style={{ paddingLeft: (heading.level - 1) * 12 }}>
              <button type="button" onClick={() => onGoTo(index)}>
                {heading.text}
              </button>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
