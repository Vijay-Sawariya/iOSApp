/** Retry only read requests rejected by temporarily unavailable infrastructure. */
export async function fetchEnquiriesWithRetry(
  fetchPage: () => Promise<Response>,
  isCurrentSession: () => boolean,
): Promise<Response> {
  for (let attempt = 0; ; attempt++) {
    const response = await fetchPage();
    if (![502, 503, 504].includes(response.status) || attempt >= 2 || !isCurrentSession()) {
      return response;
    }
    await new Promise<void>(resolve => setTimeout(resolve, 1000 * (attempt + 1)));
    if (!isCurrentSession()) return response;
  }
}
