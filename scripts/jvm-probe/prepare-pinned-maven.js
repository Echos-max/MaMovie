const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { execFileSync } = require('node:child_process');

// Use the same Maven version as the pinned Yingxia Java host build.
const name = 'apache-maven-3.9.9';
const url = 'https://repo.maven.apache.org/maven2/org/apache/maven/apache-maven/3.9.9/apache-maven-3.9.9-bin.tar.gz';
const sha512 = 'a555254d6b53d267965a3404ecb14e53c3827c09c3b94b5678835887ab404556bfaf78dcfe03ba76fa2508649dca8531c74bca4d5846513522404d48e8c4ac8b';
function verifyArchive(file) {
  if (createHash('sha512').update(fs.readFileSync(file)).digest('hex') !== sha512) throw new Error('Maven archive SHA-512 mismatch');
  const entries = execFileSync('tar', ['-tzf', file], { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 }).split(/\r?\n/).filter(Boolean);
  if (entries.some(entry => !entry.startsWith(name + '/') || entry.includes('\\') || entry.split('/').includes('..'))) throw new Error('Unexpected Maven archive path');
  if (!entries.includes(name + '/bin/mvn')) throw new Error('Maven archive missing launcher');
}
function prepareMaven(tools) {
  fs.mkdirSync(tools, { recursive: true });
  const target = path.join(tools, name), launcher = path.join(target, 'bin/mvn');
  const archive = path.join(tools, name + '-bin.tar.gz');
  if (!fs.existsSync(archive)) {
    const dir = fs.mkdtempSync(path.join(tools, '.maven-download-'));
    const temporary = path.join(dir, 'archive.tar.gz');
    try {
      execFileSync('curl', ['--fail','--silent','--show-error','--location','--proto','=https','--proto-redir','=https','--connect-timeout','20','--max-time','180','--retry','2','--max-filesize',String(16*1024*1024),'--output',temporary,url], { stdio: 'inherit' });
      verifyArchive(temporary);
      fs.renameSync(temporary, archive);
    } finally { fs.rmSync(temporary, { force: true }); fs.rmdirSync(dir); }
  }
  verifyArchive(archive);
  if (!fs.existsSync(launcher)) {
    if (fs.existsSync(target)) throw new Error('Incomplete Maven directory: ' + target);
    const stage = fs.mkdtempSync(path.join(tools, '.maven-stage-'));
    try {
      execFileSync('tar', ['-xzf', archive, '-C', stage], { stdio: 'inherit' });
      if (!fs.existsSync(path.join(stage,name,'bin/mvn'))) throw new Error('Extracted Maven launcher missing');
      fs.renameSync(path.join(stage,name), target);
    } finally { fs.rmdirSync(stage); }
  }
  return launcher;
}
module.exports = { prepareMaven, verifyArchive };
if (require.main === module) console.log(prepareMaven(path.resolve(process.argv[2] || 'build/yingxia-builder/tools')));
