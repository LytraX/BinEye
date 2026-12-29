import { firstSentence } from './first-sentence';

it.each([
  ['Moves it from ! to ~ and back. The rest stays.', 'Moves it from ! to ~ and back.'],
  ['Up to 1.5 MiB. More is refused.', 'Up to 1.5 MiB.'],
  ['One sentence, no end', 'One sentence, no end'],
])('takes the first sentence of "%s"', (text, sentence) => {
  expect(firstSentence(text)).toBe(sentence);
});
