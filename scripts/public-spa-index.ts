import mongoose from 'mongoose';
import {createHash} from 'node:crypto';
import {Spa} from '../src/lib/models';
import {hasPublicSpaSlugIndex,publicSpaSlugIndex} from '../src/lib/public-spa-index';
import {assertPreviewDatabase} from '../src/lib/preview-database';

// Standalone, no env-file loading, seed, syncIndexes, data edits or index drops.
async function main() {
  const uri=process.env.MONGODB_URI||'';
  const approved=process.env.SPACARE_APPROVED_URI_SHA256||'';
  if(!uri||!/^[a-f0-9]{64}$/.test(approved)||createHash('sha256').update(uri).digest('hex')!==approved)
    throw new Error('TARGET_NOT_APPROVED');
  assertPreviewDatabase(uri,process.env);
  const apply=process.argv.includes('--apply');
  if(apply&&process.env.SPACARE_PUBLIC_INDEX_APPLY!=='APPROVED')throw new Error('APPLY_NOT_APPROVED');
  await mongoose.connect(uri,{autoIndex:false,autoCreate:false,serverSelectionTimeoutMS:8000});
  const duplicates=await Spa.aggregate([{$match:{slug:{$type:'string'}}},{$group:{_id:'$slug',n:{$sum:1}}},{$match:{n:{$gt:1}}},{$count:'groups'}]);
  if(duplicates.length)throw new Error('DUPLICATE_SLUGS');
  let indexes=await Spa.collection.indexes();
  if(!hasPublicSpaSlugIndex(indexes)&&apply) {
    // Refuse incompatible definitions; an operator must review them separately.
    if(indexes.some(index=>JSON.stringify(index.key)==='{"slug":1}'))throw new Error('INDEX_OPTIONS_CONFLICT');
    await Spa.collection.createIndex(publicSpaSlugIndex.key,publicSpaSlugIndex.options);
    indexes=await Spa.collection.indexes();
  }
  const ready=hasPublicSpaSlugIndex(indexes);
  console.log(JSON.stringify({mode:apply?'apply':'check',slugIndexReady:ready}));
  if(!ready)process.exitCode=2;
}
main().catch(error=>{
  const safe=['TARGET_NOT_APPROVED','APPLY_NOT_APPROVED','DUPLICATE_SLUGS','INDEX_OPTIONS_CONFLICT','DB_CONFIG_INVALID'];
  console.error(safe.includes(error.message)?error.message:'PUBLIC_INDEX_CHECK_FAILED');
  process.exitCode=1;
}).finally(()=>mongoose.disconnect());
