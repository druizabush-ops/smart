let stylesLoaded = false;

export async function mount(ctx) {
  if (!stylesLoaded) {
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = "/modules/lab_monitor/styles.css";
    document.head.append(link);
    stylesLoaded = true;
  }
  ctx.app.innerHTML = '<iframe class="lab-monitor-frame" src="/lab-monitor-app/" title="SMART PO Лаборатория"></iframe>';
  return () => { ctx.app.innerHTML = ""; };
}
