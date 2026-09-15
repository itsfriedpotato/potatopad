// Configure the public origin when a proxy rewrites Request.url to an internal
// hostname. Never derive the trusted origin from a caller's forwarded headers.
export function publicOrigin(req:Request):string|null {
 try {
  const value=process.env.ADMIN_PUBLIC_ORIGIN??new URL(req.url).origin;
  const url=new URL(value);
  return ['http:','https:'].includes(url.protocol)&&url.origin===value?value:null;
 }catch{return null;}
}
