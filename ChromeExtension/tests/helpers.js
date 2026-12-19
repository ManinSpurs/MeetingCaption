// A fake fetch that records requests and answers with a fixed status and JSON body.
export function fakeFetch(status, body) {
  const calls = [];
  const impl = async (url, init) => {
    calls.push({ url, init });
    return { status, json: async () => body };
  };
  impl.calls = calls;
  return impl;
}
