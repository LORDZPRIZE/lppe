const installButton = document.getElementById("installLordzprize");
const installHelp = document.getElementById("installLordzprizeHelp");
const standalone = window.matchMedia("(display-mode: standalone)");
let installPrompt;

if (installButton && installHelp) {
  function toggleHelp(visible) {
    installHelp.hidden=!visible;
    installButton.setAttribute("aria-expanded",String(visible));
  }
  function hideInstall() {
    installButton.hidden = true;
    toggleHelp(false);
  }
  if (standalone.matches || navigator.standalone) hideInstall();
  window.addEventListener("beforeinstallprompt",event => {
    event.preventDefault();
    installPrompt=event;
  });
  window.addEventListener("appinstalled",hideInstall);
  standalone.addEventListener?.("change",event => {
    if (event.matches) hideInstall();
  });
  installButton.addEventListener("click",async()=>{
    const prompt=installPrompt;
    if (!prompt) {
      toggleHelp(installHelp.hidden);
      return;
    }
    installPrompt=undefined;
    installButton.disabled=true;
    try {
      const {outcome}=await prompt.prompt();
      if (outcome==="accepted") hideInstall();
    } catch {
      toggleHelp(true);
    } finally {
      installButton.disabled=false;
    }
  });
}

if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("/lordzprize-sw.js").catch(()=>{});
}
