export const publicSpaSlugIndex={key:{slug:1 as const},options:{unique:true,partialFilterExpression:{slug:{$type:'string'}}}};

export function hasPublicSpaSlugIndex(indexes:ReadonlyArray<Record<string,any>>) {
  return indexes.some(index=>JSON.stringify(index.key)===JSON.stringify(publicSpaSlugIndex.key)&&
    index.unique===true&&!index.sparse&&!index.hidden&&index.expireAfterSeconds===undefined&&
    (!index.collation||index.collation.locale==='simple')&&
    JSON.stringify(index.partialFilterExpression)===JSON.stringify(publicSpaSlugIndex.options.partialFilterExpression));
}
