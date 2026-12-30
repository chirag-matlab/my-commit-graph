/** What VS Code gives a page, for the same page in a JetBrains IDE. */
{
  let state;
  window.acquireVsCodeApi = () => ({
    getState: () => state,
    setState: (next) => { state = next; },
    postMessage: (message) => tellIde(JSON.stringify(message)), // Session.kt puts tellIde in front of this file
  });
  const listen = async () => {
    for (;;) {
      const messages = await (await fetch('/next')).json(); // it answers when there is something
      for (const data of messages) {
        if (data.type === 'theme') paint(data.isDark);
        else window.postMessage(data, '*');
      }
    }
  };
  const paint = (isDark) => {
    document.body.classList.toggle('vscode-dark', isDark);
    document.body.classList.toggle('vscode-light', !isDark);
    document.getElementById('theme').href = `/theme.css?${Date.now()}`;
  };
  addEventListener('load', () => {
    const still = matchMedia('(prefers-reduced-motion: reduce)');
    const follow = () => document.body.classList.toggle('vscode-reduce-motion', still.matches);
    still.addEventListener('change', follow);
    follow();
    listen(); // the page listens for messages by then
  });
}
