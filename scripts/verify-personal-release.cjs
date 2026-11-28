const fs = require('node:fs');
const path = require('node:path');
const { apiBase, assetBase } = require('../src/config/shared-endpoints.json');
const dir = process.argv[2];
const platform = process.argv[3];
let file;
if (platform === 'web') {
  const entries = fs.readdirSync(path.join(dir, '_expo/static/js/web')).filter(x => /^index-.*[.]js$/.test(x));
  if (entries.length !== 1) throw Error('Expected one PWA entry point');
  file = path.join(dir, '_expo/static/js/web', entries[0]);
} else {
  const metadata = JSON.parse(fs.readFileSync(path.join(dir, 'metadata.json')));
  file = path.join(dir, metadata.fileMetadata[platform].bundle);
}
const bytes = fs.readFileSync(file);
if (![apiBase, assetBase].every(url => bytes.includes(url))) throw Error('Missing personal AWS endpoint');
if (['dkfiwkal2ezg9.cloudfront.net','d1eazfl0tw7r0v.cloudfront.net','api.rougether.com','3.34.189.236'].some(host => bytes.includes(host))) {
  throw Error('Bundle includes an obsolete endpoint');
}
