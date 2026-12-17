/* ======== Phone back button / back swipe closes the open popup ========
   Every popup (.modal on the page) adds one step to the browser history. Going back closes the top popup
   and keeps you on the same screen; closing a popup with its own buttons takes that step away again,
   so the next back works as usual. Works for every popup in the app without changing them. */
(function(){
  const H = {n: 0, skip: 0};                         // history steps we added (one per open popup), steps we're undoing ourselves
  const open = () => [...document.querySelectorAll("body > .modal")];
  function sync(){
    const k = open().length;
    while(H.n < k){ try{ history.pushState({drwModal: H.n + 1}, ""); }catch(_){ break; } H.n++; }
    if(H.n > k){
      const extra = H.n - k; H.n = k;
      // after the click that closed it has finished, take its step(s) out of the history
      setTimeout(() => { H.skip++; try{ history.go(-extra); }catch(_){ H.skip--; } }, 0);
    }
  }
  function closeTop(){
    const m = open().pop(); if(!m) return;
    m.dispatchEvent(new KeyboardEvent("keydown", {key: "Escape", bubbles: true}));   // each popup closes itself on Escape
    if(m.isConnected){ m.dispatchEvent(new Event("closing")); m.remove(); }
  }
  window.addEventListener("popstate", () => {
    if(H.skip){ H.skip--; return; }
    if(H.n > 0 && open().length){ H.n--; closeTop(); return; }
    H.n = Math.min(H.n, open().length);
    // landed on a leftover popup step with no popup open (e.g. after a reload): step over it
    if(history.state?.drwModal && !open().length){ try{ history.back(); }catch(_){} }
  });
  const start = () => new MutationObserver(sync).observe(document.body, {childList: true});
  document.body ? start() : document.addEventListener("DOMContentLoaded", start);
})();
