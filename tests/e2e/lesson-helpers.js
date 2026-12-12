// In-page script that answers the current lesson question correctly, using
// the vocabulary. Speak and Write questions are skipped with "Can't … now"
// unless `produce` is set. Returns the question type it answered.
export function answerCorrectly(vocabulary, { wrong = false } = {}) {
  return `(() => {
    const V = ${JSON.stringify(vocabulary)};
    const lesson = document.querySelector('.lesson');
    if (!lesson) return document.querySelector('.lesson-summary') ? 'summary' : 'none';
    const type = lesson.dataset.qtype;
    const word = V[lesson.dataset.word];
    const wrong = ${wrong};
    const pick = value => {
      const options = [...document.querySelectorAll('.option')];
      const button = wrong ? options.find(option => option.dataset.option !== value) : options.find(option => option.dataset.option === value);
      button.click();
    };
    if (type === 'meaning') pick(word.meaning);
    else if (type === 'hanzi' || type === 'listen') pick(word.hanzi);
    else if (type === 'tone') pick(word.pinyin);
    else if (type === 'build') {
      const used = new Set();
      const chars = wrong ? [...word.hanzi].reverse() : [...word.hanzi];
      for (const char of chars) {
        const tile = [...document.querySelectorAll('.tile-bank .tile')].find(item => item.textContent === char && !used.has(item.dataset.tile));
        used.add(tile.dataset.tile);
        document.querySelector('.tile-bank [data-tile="' + tile.dataset.tile + '"]').click();
      }
    } else if (type === 'match') {
      const labels = [...document.querySelectorAll('[data-match-side="left"]')].map(item => item.dataset.match);
      for (const label of labels) {
        document.querySelector('[data-match-side="left"][data-match="' + CSS.escape(label) + '"]').click();
        document.querySelector('[data-match-side="right"][data-match="' + CSS.escape(label) + '"]').click();
      }
    } else if (type === 'speak' || type === 'write') {
      document.querySelector('[data-action="skip-' + type + '"]').click();
      return type;
    }
    document.querySelector('[data-action="check-answer"]')?.click();
    return type;
  })()`;
}
