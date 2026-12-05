import { memo } from "react";

export default memo(function WindowControls({
  onSelectWindow,
  selectedWindowId,
  windowOptions
}) {
  return (
    <fieldset className="controlGroup">
      <legend className="visuallyHidden">Time range</legend>
      {windowOptions.map((option) => (
        <button
          key={option.id}
          type="button"
          aria-pressed={option.id === selectedWindowId}
          onClick={() => onSelectWindow(option.id)}
        >
          {option.label}
        </button>
      ))}
    </fieldset>
  );
});
