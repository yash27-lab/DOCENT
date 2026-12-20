import { useEffect, useState } from "react";

export function CopyControl({value,label,accessibleLabel}: {value:string;label:string;accessibleLabel?:string}) {
  const [feedback,setFeedback] = useState("");
  useEffect(() => {
    if (!feedback) return;
    const timeout = window.setTimeout(()=>setFeedback(""),1800);
    return ()=>window.clearTimeout(timeout);
  }, [feedback]);

  async function copy() {
    try {
      setFeedback(await window.docent.copyText(value) ? "Copied" : "Could not copy");
    } catch { setFeedback("Could not copy"); }
  }
  return (
    <span className="copy-control">
      <button className="utility-button" type="button" disabled={!window.docent} aria-label={accessibleLabel ?? label} onClick={copy}>{label}</button>
      {feedback && <small role="status">{feedback}</small>}
    </span>
  );
}
