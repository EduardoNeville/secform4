// Recent open-market insider sales from secform4.com's /insider-sales table.
import { fetchDoc, parseTransactionFlowTable } from '../lib.mjs';

const SOURCE_URL = 'https://www.secform4.com/insider-sales';

export const input = { type: 'object', additionalProperties: true, properties: {} };

export async function handler(input) {
  const doc = await fetchDoc(SOURCE_URL);
  const transactions = parseTransactionFlowTable(doc.text, 'sales');
  return { source_url: SOURCE_URL, count: transactions.length, transactions };
}
