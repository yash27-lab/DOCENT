import { useEffect } from "react";

export type CloseState = {dirty:boolean;draftOpen:boolean;inspecting:boolean;exporting:boolean};

export function hasUnfinishedWork(state: CloseState): boolean {
  return state.dirty || state.draftOpen || state.inspecting || state.exporting;
}

export function useCloseProtection(state: CloseState) {
  const protect = hasUnfinishedWork(state);
  useEffect(()=>{
    if (!protect) return;
    const handle = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload",handle);
    return ()=>window.removeEventListener("beforeunload",handle);
  },[protect]);
}
