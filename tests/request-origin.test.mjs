import test from 'node:test';
import assert from 'node:assert/strict';
import {isAllowedRequestOrigin} from '../src/lib/request-origin.ts';

const preview={APP_ORIGIN:'https://spa.example',VERCEL:'1',VERCEL_ENV:'preview',
  VERCEL_URL:'spacare-1oy9m6nkh-hviet15.vercel.app',VERCEL_BRANCH_URL:'spa-git-feature-team.vercel.app'};

test('Vercel preview accepts its exact deployment and branch URLs despite a different APP_ORIGIN',()=>{
  for(const origin of ['https://'+preview.VERCEL_URL,'https://'+preview.VERCEL_BRANCH_URL,preview.APP_ORIGIN])
    assert.equal(isAllowedRequestOrigin(origin,preview),true);
  assert.equal(isAllowedRequestOrigin('https://'+preview.VERCEL_URL,{...preview,APP_ORIGIN:undefined}),true);
  assert.equal(isAllowedRequestOrigin('https://'+preview.VERCEL_URL,{...preview,APP_ORIGIN:'invalid'}),true);
});

test('preview does not trust other deployments, missing origins or alternate schemes and ports',()=>{
  for(const origin of [null,'null','', 'https://other-project.vercel.app','https://'+preview.VERCEL_URL+'.evil.test',
    'http://'+preview.VERCEL_URL,'https://'+preview.VERCEL_URL+':444','https://evil.test'])
    assert.equal(isAllowedRequestOrigin(origin,preview),false,origin);
});

test('production and local environments retain explicit APP_ORIGIN only',()=>{
  for(const env of [{...preview,VERCEL_ENV:'production'},{...preview,VERCEL_ENV:'development'},
    {...preview,VERCEL:undefined},{...preview,VERCEL_ENV:undefined}]){
    assert.equal(isAllowedRequestOrigin(preview.APP_ORIGIN,env),true);
    assert.equal(isAllowedRequestOrigin('https://'+preview.VERCEL_URL,env),false);
  }
  assert.equal(isAllowedRequestOrigin('http://localhost:3000',{APP_ORIGIN:'http://localhost:3000/path'}),true);
  assert.equal(isAllowedRequestOrigin('http://127.0.0.1:3000',{APP_ORIGIN:'http://localhost:3000'}),false);
});

test('malformed configuration fails closed without allowing wildcard or injected host values',()=>{
  for(const host of ['*.vercel.app','https://spa.vercel.app','evil.test/path','evil.test:443','user@evil.test',
    'evil.test?x=1','evil.test#x','evil.test,spa.vercel.app','-bad.vercel.app','bad..vercel.app'])
    assert.equal(isAllowedRequestOrigin('https://evil.test',{VERCEL:'1',VERCEL_ENV:'preview',VERCEL_URL:host}),false);
  for(const APP_ORIGIN of [undefined,'invalid','null','file:///tmp/a','https://user:password@evil.test'])
    assert.equal(isAllowedRequestOrigin('https://evil.test',{APP_ORIGIN}),false);
});
