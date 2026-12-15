/**
 * English messages of a typed amount or decimal number that cannot be read (0.8.2): numbers follow the person's
 * regional format (`lib/number-input.ts`); `{example}` is an example in that format ("1,234.50", "1.234,50").
 */
export const numberInputMessages = {
  numberInput: {
    amountInvalid: 'Enter an amount such as {example}.',
    numberInvalid: 'Enter a number such as {example}.',
    ambiguous: 'This can be read in two ways. Write it like {example}.',
    amountDecimals_one: 'Amounts in {currency} have at most {count} decimal place.',
    amountDecimals_other: 'Amounts in {currency} have at most {count} decimal places.',
    amountNoDecimals: 'Amounts in {currency} have no decimals.',
    numberDecimals_one: 'Use at most {count} decimal place.',
    numberDecimals_other: 'Use at most {count} decimal places.',
    numberNoDecimals: 'Enter a whole number.',
  },
};
