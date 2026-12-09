/** The one way out of a secondary view (Environments, Archived, Settings): top left, labelled "Back". */
export function BackButton({ onBack }: { onBack: () => void }) {
  return (
    <button type="button" className="back-button" onClick={onBack}>
      <span aria-hidden="true">←</span> Back
    </button>
  );
}
