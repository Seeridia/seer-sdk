import { defineSignIn } from '@seeridia/authority'
defineSignIn()
document.getElementById('app').innerHTML =
  '<main><h1>Blog</h1><textarea aria-label="Draft" placeholder="Write a reply…"></textarea><seer-sign-in mode="popup"></seer-sign-in></main>'
