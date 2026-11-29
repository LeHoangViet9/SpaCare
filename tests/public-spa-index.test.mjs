import test from 'node:test';
import assert from 'node:assert/strict';
import {hasPublicSpaSlugIndex,publicSpaSlugIndex} from '../src/lib/public-spa-index.ts';
test('public slug readiness requires a usable global unique partial string index',()=>{
  const valid={key:publicSpaSlugIndex.key,...publicSpaSlugIndex.options};
  assert.equal(hasPublicSpaSlugIndex([valid]),true);
  for(const change of [{unique:false},{key:{spaId:1,slug:1}},{partialFilterExpression:undefined},
    {partialFilterExpression:{slug:{$exists:true}}},{hidden:true},{sparse:true},{collation:{locale:'en'}}])
    assert.equal(hasPublicSpaSlugIndex([{...valid,...change}]),false);
  assert.equal(hasPublicSpaSlugIndex([]),false);
});
