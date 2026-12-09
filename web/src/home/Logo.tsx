import markUrl from "../brand/chalk-laptop.png";

/** The one chalk mark. Every logo imports this file. */
export const chalkMarkUrl = markUrl;

type LogoProps = { size?: number; wordmark?: boolean };

/** The chalk laptop, and, beside it, the word Blackboard in Lora bold. */
export function Logo({ size = 72, wordmark = false }: LogoProps) {
  return (
    <span className={wordmark ? "brand-lockup" : "brand-mark"}>
      <img
        className="logo-mark"
        src={markUrl}
        alt={wordmark ? "" : "Blackboard"}
        width={size}
        height={size}
      />
      {wordmark ? <span className="brand-word">Blackboard</span> : null}
    </span>
  );
}
