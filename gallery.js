for(const group of document.querySelectorAll('.viewer')){
 const slides=[...group.querySelectorAll('.slide')]
 const controls=[...group.querySelectorAll('.choices button')]
 for(const step of group.querySelectorAll('[data-step]')){
  step.onclick=()=>{
   const current=slides.findIndex(s=>!s.hidden)
   controls[(current+Number(step.dataset.step)+slides.length)%slides.length].click()
  }
 }
 for(const [i,button] of controls.entries()){
  button.onclick=()=>{
   slides.forEach((s,j)=>s.hidden=i!==j)
   controls.forEach((b,j)=>b.setAttribute('aria-pressed',String(i===j)))
   group.querySelector('output').textContent=(i+1)+' / '+slides.length
  }
  button.onkeydown=e=>{
   if(!['ArrowLeft','ArrowRight'].includes(e.key))return
   e.preventDefault()
   const target=controls[(i+(e.key==='ArrowRight'?1:-1)+controls.length)%controls.length]
   target.focus()
   target.click()
  }
 }
}
const dialog=document.querySelector('dialog')
for(const a of document.querySelectorAll('figure a, a.enlarge')){
 a.title='View larger image'
 a.onclick=e=>{
  e.preventDefault()
  const image=dialog.querySelector('img')
  dialog.querySelector('output').textContent=a.classList.contains('enlarge')?a.firstElementChild.alt:a.nextElementSibling.innerText; image.src=a.href
  image.alt=a.firstElementChild.alt
  dialog.classList.remove('enlarged');dialog.querySelector('.zoom').textContent='Zoom in';dialog.showModal()
  dialog.querySelector('section').scrollTo(0,0)
 }
}
dialog.querySelector('button').onclick=()=>dialog.close()
dialog.onclick=e=>{if(e.target===dialog)dialog.close()}

dialog.querySelector('.zoom').onclick=e=>{
 e.target.textContent=dialog.classList.toggle('enlarged')?'Fit image':'Zoom in'
}
