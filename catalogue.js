const field = document.querySelector('#field')
const sections = document.querySelectorAll('.collection')
function filterProjects() {
  let total = 0
  for (const section of sections) {
    const cards = section.querySelectorAll('article')
    let visible = 0
    for (const card of cards) {
      card.hidden = !!field.value && field.value !== card.dataset.field
      if (!card.hidden) visible++
    }
    section.hidden = !visible
    total += visible
  }
  document.querySelector('#count').textContent = total + (total === 1 ? ' project' : ' projects')
}
field.addEventListener('change', filterProjects)
window.addEventListener('pageshow', filterProjects)
filterProjects()

for (const group of document.querySelectorAll('.exhibit')) {
  const frames = [...group.querySelectorAll('.frame')]
  if (frames.length < 2) continue
  let index = 0
  function move(step) {
    frames[index].hidden = true
    index = (index + step + frames.length) % frames.length
    frames[index].hidden = false
    group.querySelector('.rail span').textContent = frames[index].firstElementChild.alt
    group.querySelector('output').textContent = (index + 1) + ' / ' + frames.length
  }
  for (const button of group.querySelectorAll('button')) {
    button.addEventListener('click', () => move(Number(button.dataset.turn)))
    button.addEventListener('keydown', event => {
      if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return
      event.preventDefault()
      move(event.key === 'ArrowRight' ? 1 : -1)
    })
  }
}
