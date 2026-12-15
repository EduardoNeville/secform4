// Recent significant insider purchases from secform4.com's /significant-buys table.
// "Significant" is the site's own filter (their page selection); it is not re-derived here.
import { fetchDoc, parseTransactionFlowTable } from '../lib.mjs';

const SOURCE_URL = 'https://www.secform4.com/significant-buys';

export const input = { type: 'object', additionalProperties: true, properties: {} };

export async function handler(input) {
  const doc = await fetchDoc(SOURCE_URL);
  const transactions = parseTransactionFlowTable(doc.text, 'significant-buys');
  return { source_url: SOURCE_URL, count: transactions.length, transactions };
}
