export const page = `<!doctype html>
<html lang="en"><meta charset="utf-8">
<title>SEER sign-in example</title>
<form method="post" action="/auth/login">
  <input type="hidden" name="returnTo" value="/">
  <button>Sign in</button>
</form>
<a href="/api/me">Check the protected API</a>
<form method="post" action="/auth/logout"><button>Sign out</button></form>
</html>`
export const port = Number(process.env.PORT || 3000)
