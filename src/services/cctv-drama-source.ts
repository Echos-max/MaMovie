export const cctvDramaUrl = 'https://tv.cctv.com/special/ysbk/';
export const cctvDramaApi = 'csp_MarcoCctvDrama';
export const cctvLibraryUrl = 'https://tv.cctv.com/yxg/dsj/index.shtml';
export const cctvLibraryApi = 'csp_MarcoCctvLibrary';

export function isCctvDramaSubscription(url: URL) {
  return url.origin === 'https://tv.cctv.com' &&
    /^\/special\/ysbk(?:\/index\.shtml|\/)?$/.test(url.pathname) &&
    !url.username && !url.password && !url.search;
}

export function isCctvLibrarySubscription(url: URL) {
  return url.origin === 'https://tv.cctv.com' &&
    /^\/yxg\/dsj(?:\/index\.shtml|\/)?$/.test(url.pathname) &&
    !url.username && !url.password && !url.search;
}
