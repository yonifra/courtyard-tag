export function httpsOrigin(value,name) {
  const origin=value?.replace(/\/$/,'');
  const url=URL.canParse(origin)?new URL(origin):null;
  if(url?.protocol!=='https:' || url.origin!==origin || !/^[a-z0-9.:[\]-]+$/.test(url.host))
    throw new Error(`${name} must be one HTTPS origin without a path, e.g. https://game.example.com`);
  return origin;
}
