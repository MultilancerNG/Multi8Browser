// This packaged upstream has no external network access. Its HttpOnly cookie
// exercises the same encrypted session persistence as a live site.
export const demoOrigin = 'https://notebook.multi8.invalid';
export async function serveDemo(route) {
  const request = route.request();
  const url = new URL(request.url());
  if (url.origin !== demoOrigin) return route.abort();
  if (url.pathname === '/sign-in' && request.method() === 'POST') {
    return route.fulfill({
      status: 200,
      body: 'ok',
      headers: {
        'set-cookie':
          'notebook_session=sample-workspace; Secure; HttpOnly; SameSite=Strict; Path=/',
      },
    });
  }
  if (url.pathname !== '/') return route.fulfill({ status: 404, body: '' });
  const signedIn = (await request.allHeaders()).cookie
    ?.split('; ')
    .includes('notebook_session=sample-workspace');
  const html = `<!doctype html><html lang="en"><meta charset="utf-8"><title>Sample notebook</title>
  <style>
    *{box-sizing:border-box}body{margin:0;background:#f2f3ec;color:#203323;font:21px system-ui}
    header{background:#203323;color:white;padding:20px 6vw;font-weight:700}
    main{margin:6vh auto;padding:36px;width:min(86%,800px);background:#fff;border:1px solid #d5ddcf;border-radius:14px}
    h1{font-size:clamp(26px,5vw,44px);letter-spacing:-.04em;margin:0 0 12px}
    p{color:#4e6053;line-height:1.6}button{padding:12px 24px;border:0;background:#29573d;color:white;border-radius:7px;font:inherit;cursor:pointer}
    textarea{width:100%;height:22vh;border:1px solid #7d9185;border-radius:6px;font:inherit;padding:16px;margin:10px 0}
  </style><header>Notebook</header><main>${
    signedIn
      ? '<h1>Team notebook</h1><p>This sample account stays signed in when a teammate opens the same profile.</p><label>Shared note<textarea id="note" placeholder="Write a note"></textarea></label><button id="save">Save note</button><span id="result" role="status"></span><script>note.value=localStorage.note||"";save.onclick=()=>{localStorage.note=note.value;result.textContent=" Saved"}</script>'
      : '<h1>Sample notebook</h1><p>Sign in to this offline sample to try sharing a browser profile. No account or password is required.</p><button id="sign">Sign in to sample notebook</button><script>sign.onclick=async()=>{await fetch("/sign-in",{method:"POST"});location.reload()}</script>'
  }
  </main></html>`;
  await route.fulfill({ contentType: 'text/html; charset=utf-8', body: html });
}
