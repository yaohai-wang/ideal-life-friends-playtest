export type ControlIconName = "close" | "collapse" | "expand" | "plus" | "minus" | "reset" | "garden" | "up" | "down" | "left" | "right";

const paths: Record<ControlIconName, string> = {
  close: "M6 6l12 12M18 6 6 18",
  collapse: "M5 12h14",
  expand: "M8 3H3v5M16 3h5v5M21 16v5h-5M8 21H3v-5",
  plus: "M12 5v14M5 12h14",
  minus: "M5 12h14",
  reset: "M4 9a8 8 0 1 1 0 6M4 3v6h6",
  garden: "M12 3 5 11h4l-5 6h7v4h2v-4h7l-5-6h4z",
  up: "m6 14 6-6 6 6",
  down: "m6 10 6 6 6-6",
  left: "m14 6-6 6 6 6",
  right: "m10 6 6 6-6 6",
};

export function ControlIcon({ name }: { name: ControlIconName }) {
  return <svg className="control-icon" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false"><path d={paths[name]} /></svg>;
}
