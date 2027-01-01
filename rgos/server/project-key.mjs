// Compare labels inside an already authorized workspace. Preserve the
// supplied spelling for display, attribution, receipts and exact retries.
export const projectKey = (value) => value.normalize('NFKC').trim().replace(/\s+/gu, ' ').toLowerCase()
