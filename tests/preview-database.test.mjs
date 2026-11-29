import test from 'node:test';
import assert from 'node:assert/strict';
import {assertPreviewDatabase} from '../src/lib/preview-database.ts';

test('Preview only connects to the pinned staging host and spacare_test, without changing Production',()=>{
  const preview={VERCEL_ENV:'preview'};
  assert.doesNotThrow(()=>assertPreviewDatabase('mongodb+srv://synthetic:unused@spacare-staging.vufhaa2.mongodb.net/spacare_test?retryWrites=true',preview));
  for(const uri of ['mongodb+srv://production.invalid/spacare_test','mongodb+srv://spacare-staging.vufhaa2.mongodb.net/spacare_prod',
    'mongodb+srv://spacare-staging.vufhaa2.mongodb.net/spacare_live','mongodb+srv://spacare-staging.vufhaa2.mongodb.net/',
    'mongodb://spacare-staging.vufhaa2.mongodb.net/spacare_test','invalid']) {
    assert.throws(()=>assertPreviewDatabase(uri,preview),/^Error: DB_CONFIG_INVALID$/);
    assert.doesNotThrow(()=>assertPreviewDatabase(uri,{VERCEL_ENV:'production'}));
    assert.doesNotThrow(()=>assertPreviewDatabase(uri,{}));
  }
});
