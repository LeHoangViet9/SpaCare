// Deployment policy, not a client option. Production keeps its existing target.
export function assertPreviewDatabase(uri:string,env:Record<string,string|undefined>) {
  if(env.VERCEL_ENV!=='preview') return;
  let target:URL;
  try { target=new URL(uri); } catch { throw new Error('DB_CONFIG_INVALID'); }
  if(target.protocol!=='mongodb+srv:' || target.hostname!=='spacare-staging.vufhaa2.mongodb.net' ||
    target.port || target.hash || decodeURIComponent(target.pathname)!=='/spacare_test')
    throw new Error('DB_CONFIG_INVALID');
}
