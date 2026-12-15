// Recent open-market insider purchases from secform4.com's /all-buys table.
import { fetchDoc, parseTransactionFlowTable } from '../lib.mjs';

const SOURCE_URL = 'https://www.secform4.com/all-buys';

export const input = { type: 'object', additionalProperties: true, properties: {} };

export async function handler(input) {
  const doc = await fetchDoc(SOURCE_URL);
  const transactions = parseTransactionFlowTable(doc.text, 'buys');
  return { source_url: SOURCE_URL, count: transactions.length, transactions };
}
