import { mountSignIn } from './sdk.js'
const get = (s) => document.querySelector(s)
const text = get('textarea')
const feedback = get('#feedback')
let owner
const { client } = mountSignIn(get('#account'), {
  mode: 'popup',
  locale: 'zh-CN',
  onChange: (s) => {
    get('#options').hidden = !!s.user || s.phase === 'waiting'
    if (owner && owner !== s.user?.id) {
      text.value = ''
      feedback.textContent = ''
    }
    owner = s.user?.id
    get('#save').disabled = !owner
  },
})
get('#github').onclick = () => client.signIn({ mode: 'popup', method: 'github' })
get('#redirect').onclick = () => client.signIn({ mode: 'redirect' })
get('#save').onclick = async () => {
  const original = owner,
    body = text.value
  if (!original || !body.trim()) return
  const res = await fetch('/api/drafts', { method: 'POST', headers: { 'x-draft-owner': original }, body })
  if (original !== owner) return
  if (res.ok) {
    feedback.textContent = '已保存 · Saved'
    if (text.value === body) text.value = ''
  } else {
    feedback.textContent = '保存失败 · Check session'
    await client.getSession()
  }
}
