import base64,copy,hashlib,importlib.util,io,json,pathlib,tarfile,tempfile,unittest
import subprocess
ROOT=pathlib.Path(__file__).resolve().parent.parent
def load(name,path):
 spec=importlib.util.spec_from_file_location(name,path);m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m);return m
m=load('metadata_successor',ROOT/'scripts/release-dependency-metadata-successor.py')
deps=load('maintained_dependency_parser',ROOT/'deploy/update-runner/app_dependencies.py')
class MetadataPolicy(unittest.TestCase):
 def fixture(self,format=2,script=True,schema_migration=False):
  temp=tempfile.TemporaryDirectory(prefix='nova-metadata-policy-');self.addCleanup(temp.cleanup);root=pathlib.Path(temp.name).resolve()
  def put(name,value):
   path=root/name;path.parent.mkdir(parents=True,exist_ok=True);path.write_bytes(value if isinstance(value,bytes) else m.enc(value));return m.ref(path)
  old={'name':'nova-dream-edition-3','version':'2.3.5','edition3':{'buildVersion':'1.0.292','schemaVersion':55,'apiVersion':1},'dependencies':{'fixture':'1.0.0'},'engines':{'node':'>=22.19.0'},'scripts':{'build':'node build.mjs','postinstall':'node prepare.mjs'}}
  if format==3:old['scripts'].update(quality=m.OLD_QUALITY,test=m.OLD_TEST)
  lock={'name':old['name'],'version':old['version'],'lockfileVersion':3,'packages':{'':{'name':old['name'],'version':old['version'],'dependencies':old['dependencies']},'node_modules/fixture':{'version':'1.0.0'}}}
  new=copy.deepcopy(old);new['version']='2.4.0';new['edition3']['buildVersion']='1.0.293'
  if schema_migration:new['edition3']['schemaVersion']=60
  if script:new['scripts']['release:deliver']='node scripts/release-deliver.mjs'
  if format==3:new['scripts'].update(quality=m.QUALITY_COMMAND,**{'test:quality':m.QUALITY_TEST})
  target_lock=copy.deepcopy(lock);target_lock['version']=target_lock['packages']['']['version']=new['version']
  entries=[('package.json',m.enc(old)),('package-lock.json',m.enc(lock)),('node_modules',None),('node_modules/fixture',None),('node_modules/fixture/package.json',m.enc({'name':'fixture','version':'1.0.0'})),('node_modules/fixture/index.js',b'export const fixture = 1;\n'),('node_modules/.bin',None),('node_modules/.bin/fixture','../fixture/index.js')]
  archive=root/'old.tgz';expanded=0
  with tarfile.open(archive,'x:gz',format=tarfile.PAX_FORMAT) as out:
   for name,data in entries:
    item=tarfile.TarInfo(name);item.mode=0o777 if isinstance(data,str) else 0o755 if data is None else 0o644
    if data is None:item.type=tarfile.DIRTYPE;out.addfile(item)
    elif isinstance(data,str):item.type=tarfile.SYMTYPE;item.linkname=data;out.addfile(item)
    else:item.size=len(data);expanded+=len(data);out.addfile(item,io.BytesIO(data))
  description={'format':1,'archiveBytes':archive.stat().st_size,'archiveSha256':m.digest(archive),'expandedBytes':expanded,'fileCount':len(entries),'packageLockSha256':m.sha(m.enc(lock)),'dependencyGraphSha256':deps.dependency_graph_sha256(lock),'platform':'linux','arch':'x64','nodeVersion':'22.23.2','nodeAbi':127}
  helper=m.ref(ROOT/'deploy/update-runner/app_dependencies.py');pair={'candidateId':'a'*64,'applicationDependencies':description};pair_ref=put('pair.json',pair)
  native={'passed':True,'kind':'exact-231-dependency-repack-result','applicationDependencies':description,'dependencyArchive':m.ref(archive),'actualNativeIdentity':{k:description[k] for k in ('platform','arch','nodeVersion','nodeAbi')},'packerSha256':m.HELPER_SHA}
  value={'format':format,'kind':'metadata-only-dependency-successor','helper':helper,'oldArchive':m.ref(archive),'oldMetadata':put('metadata.json',description),'nativeReceipt':put('native-synthetic.json',native),'acceptedPair':pair_ref,'acceptedInstaller':put('installed-synthetic.json',{'outcome':'completed','candidateId':'a'*64,**{k:True for k in ('savedWorkVerified','accountsVerified','recoveryVerified','healthVerified')}}),'acceptedBundle':put('bundle-synthetic.json',{'format':1,'files':[{'name':'reviewed-pair.json','data':base64.b64encode(m.read(pair_ref)).decode(),'sha256':pair_ref['sha256']}]}),'acceptedCandidate':'a'*64,'targetPackage':put('target/package.json',new),'targetLock':put('target/package-lock.json',target_lock),'transition':{'fromVersion':old['version'],'toVersion':new['version'],'fromBuild':old['edition3']['buildVersion'],'toBuild':new['edition3']['buildVersion']}}
  if format in (2,3):value['releaseCommand']={'policy':'release-deliver-script-v1','command':'node scripts/release-deliver.mjs','sourceCommits':{'private':'b'*40,'public':'c'*40},'sources':{side:put(side+'/scripts/release-deliver.mjs',b'// synthetic authenticated command\n') for side in ('private','public')}}
  if format==3:value['qualityCommand']={'policy':m.QUALITY_POLICY,'command':m.QUALITY_COMMAND,'sourceCommits':dict(value['releaseCommand']['sourceCommits']),'sources':{side:put(side+'/scripts/quality.mjs',b'// synthetic paired committed quality runner\n') for side in ('private','public')}}
  if schema_migration:
   binding={'applicationTransition':copy.deepcopy(m.APPLICATION_TRANSITION),'prior':{'candidateId':value['acceptedCandidate']},'sourceCommits':value['qualityCommand']['sourceCommits'],'dependencyGraphSha256':description['dependencyGraphSha256'],'runtime':{'agentVersion':'2026.9.8'},'targets':{side:{'packageSha256':value['targetPackage']['sha256'],'packageLockSha256':value['targetLock']['sha256']} for side in ('private','public')}}
   proof={'kind':'actual-retained-startup-qualification-observation','qualificationBinding':binding,'productionAdmission':False,**{k:True for k in ('actualSettledQualification','completeMaintainedSavedAndNativeState','independentOriginalRestored','heldBootstrapVerified','workerClosed')}}
   value.update(applicationTransition=copy.deepcopy(m.APPLICATION_TRANSITION),startupQualification={'projection':put('startup-qualification.json',proof),'binding':binding})
  return root,value,old,lock,new,target_lock,put
 def test_explicit_schema_metadata_change_still_preserves_every_native_dependency_member(self):
  root,v,*_=self.fixture(format=3,schema_migration=True);out=m.produce(v,root/'produced')
  self.assertTrue(out['everyRetainedMemberIdentical']);self.assertFalse(out['newTargetStartupClaimed']);self.assertFalse(out['deliveryQualification'])
  self.assertEqual(out['input']['applicationTransition'],m.APPLICATION_TRANSITION)
  with tarfile.open(out['archive']['path'],'r:gz') as archive:self.assertEqual(json.load(archive.extractfile('package.json'))['edition3']['schemaVersion'],60)
 def test_schema_metadata_refuses_missing_or_unbound_startup_proof_before_output(self):
  for change in ('absent','rollback','package','prior','source','api','runtime'):
   root,v,old,lock,new,new_lock,put=self.fixture(format=3,schema_migration=True)
   if change=='absent':del v['startupQualification']
   else:
    q=v['startupQualification'];proof=json.loads(m.read(q['projection']))
    if change=='rollback':proof['independentOriginalRestored']=False
    elif change=='package':q['binding']['targets']['public']['packageSha256']='0'*64
    elif change=='prior':q['binding']['prior']['candidateId']='0'*64
    elif change=='source':q['binding']['sourceCommits']={**q['binding']['sourceCommits'],'public':'d'*40}
    elif change=='api':v['applicationTransition']['apiVersion']=2
    elif change=='runtime':q['binding']['runtime']['agentVersion']='2026.9.6'
    if change!='rollback':proof['qualificationBinding']=q['binding']
    q['projection']=put('changed-proof.json',proof)
   with self.assertRaises((RuntimeError,KeyError)):m.produce(v,root/'must-not-exist')
   self.assertFalse((root/'must-not-exist').exists())
 def test_explicit_v2_parser_pack_preserves_every_module_member_and_native_claim(self):
  root,v,*_=self.fixture();out=m.produce(v,root/'produced')
  self.assertEqual(out['format'],2);self.assertEqual(out['metadataPolicy'],'release-deliver-script-v1');self.assertTrue(out['everyRetainedMemberIdentical']);self.assertEqual(out['retainedMemberCount'],6)
  self.assertEqual(out['originalNativeQualificationReused'],v['nativeReceipt']);self.assertFalse(out['newNativeExecutionClaimed']);self.assertFalse(out['newTargetStartupClaimed']);self.assertTrue(out['freshFullRehearsalStillRequired'])
  before=deps.archive_members(v['oldArchive']['path'],json.loads(m.read(v['oldMetadata'])));after=deps.archive_members(out['archive']['path'],out['description'])
  self.assertEqual(m.inventory(v['oldArchive']['path'],before,v['oldArchive']['sha256']),m.inventory(out['archive']['path'],after,out['archive']['sha256']))
 def test_format1_still_refuses_script_addition_but_allows_only_versions(self):
  root,v,*_=self.fixture(format=1)
  with self.assertRaisesRegex(RuntimeError,'package-change-exceeds'):m.produce(v,root/'must-not-exist')
  self.assertFalse((root/'must-not-exist').exists())
  root,v,*_=self.fixture(format=1,script=False);self.assertEqual(m.produce(v,root/'produced')['format'],1)
 def test_all_other_package_metadata_and_complete_lock_remain_exact(self):
  root,v,old,lock,new,new_lock,put=self.fixture()
  changes=[lambda x:x['scripts'].__setitem__('postinstall','changed'),lambda x:x['scripts'].__setitem__('preinstall','new'),lambda x:x['scripts'].__setitem__('prerelease:deliver','new'),lambda x:x['scripts'].__setitem__('build','changed'),lambda x:x['engines'].__setitem__('node','24'),lambda x:x['dependencies'].__setitem__('fixture','2'),lambda x:x.__setitem__('devDependencies',{'new':'1'}),lambda x:x['scripts'].__setitem__('release:deliver','node wrong.mjs')]
  for change in changes:
   candidate=copy.deepcopy(new);change(candidate)
   with self.assertRaises(RuntimeError):m.metadata_delta(old,lock,candidate,new_lock,v['transition'],'release-deliver-script-v1')
  for location in ('','node_modules/fixture'):
   candidate=copy.deepcopy(new_lock);candidate['packages'][location]['unexpected']=True
   with self.assertRaisesRegex(RuntimeError,'dependency-lock-graph'):m.metadata_delta(old,lock,new,candidate,v['transition'],'release-deliver-script-v1')
 def test_source_absence_changed_bytes_and_unbound_path_refuse_before_output(self):
  for change in ('absent','bytes','path','different-public'):
   root,v,*_=self.fixture();ref=v['releaseCommand']['sources']['public'];path=pathlib.Path(ref['path'])
   if change=='absent':path.unlink()
   elif change=='path':ref['path']=str(path.with_name('other.mjs'))
   else:path.write_bytes(b'changed command');ref.update(m.ref(path) if change=='different-public' else {})
   with self.assertRaises((RuntimeError,FileNotFoundError)):m.produce(v,root/'must-not-exist')
   self.assertFalse((root/'must-not-exist').exists())
 def test_explicit_quality_policy_preserves_native_members_and_old_policy_semantics(self):
  root,v,old,lock,new,new_lock,_=self.fixture(format=3)
  with self.assertRaisesRegex(RuntimeError,'package-change-exceeds'):
   m.metadata_delta(old,lock,new,new_lock,v['transition'],'release-deliver-script-v1')
  out=m.produce(v,root/'produced')
  self.assertEqual(out['format'],3);self.assertEqual(out['metadataPolicy'],m.QUALITY_POLICY)
  self.assertTrue(out['everyRetainedMemberIdentical']);self.assertEqual(out['retainedMemberCount'],6)
  self.assertFalse(out['newNativeExecutionClaimed']);self.assertFalse(out['newTargetStartupClaimed'])
  self.assertTrue(out['freshFullRehearsalStillRequired']);self.assertEqual(out['input']['qualityCommand'],v['qualityCommand'])
  later=copy.deepcopy(new);later['version']='2.4.1';later['edition3']['buildVersion']='1.0.294'
  later_lock=copy.deepcopy(new_lock);later_lock['version']=later_lock['packages']['']['version']='2.4.1'
  m.metadata_delta(new,new_lock,later,later_lock,{'fromVersion':'2.4.0','toVersion':'2.4.1','fromBuild':'1.0.293','toBuild':'1.0.294'},m.QUALITY_POLICY)
 def test_quality_policy_rejects_unknown_commands_hooks_and_dependency_changes(self):
  _,v,old,lock,new,new_lock,_=self.fixture(format=3)
  changes=[lambda x:x['scripts'].__setitem__('quality','node other.mjs'),lambda x:x['scripts'].__setitem__('test','tsx --test tests/*.test.ts'),lambda x:x['scripts'].__setitem__('test:quality',m.QUALITY_TEST+' --watch'),lambda x:x['scripts'].__setitem__('test:quality',m.QUALITY_TEST.replace('4','8')),lambda x:x['scripts'].__setitem__('pretest:quality','install stuff'),lambda x:x['scripts'].__setitem__('postinstall','changed'),lambda x:x['dependencies'].__setitem__('fixture','2.0.0')]
  for change in changes:
   candidate=copy.deepcopy(new);change(candidate)
   with self.assertRaises(RuntimeError):m.metadata_delta(old,lock,candidate,new_lock,v['transition'],m.QUALITY_POLICY)
  wrong_old=copy.deepcopy(old);wrong_old['scripts']['quality']='npm test'
  with self.assertRaisesRegex(RuntimeError,'quality-command-metadata'):m.metadata_delta(wrong_old,lock,new,new_lock,v['transition'],m.QUALITY_POLICY)
  changed=copy.deepcopy(new_lock);changed['packages']['node_modules/fixture']['version']='2.0.0'
  with self.assertRaisesRegex(RuntimeError,'dependency-lock-graph'):m.metadata_delta(old,lock,new,changed,v['transition'],m.QUALITY_POLICY)
 def test_quality_proof_requires_matching_paired_committed_bytes_and_lineage(self):
  for change in ('missing','different','path','commit'):
   root,v,*_=self.fixture(format=3);source=v['qualityCommand']['sources']['public'];path=pathlib.Path(source['path'])
   if change=='missing':path.unlink()
   elif change=='different':path.write_bytes(b'different');source.update(m.ref(path))
   elif change=='path':source['path']=str(path.with_name('not-quality.mjs'))
   else:v['qualityCommand']['sourceCommits']['public']='d'*40
   with self.assertRaises((RuntimeError,FileNotFoundError)):m.produce(v,root/'must-not-exist')
   self.assertFalse((root/'must-not-exist').exists())

class FrozenGitFixture:
 """Use the actual object database for both Git layouts. Never contact origin."""

 def __init__(self, root, repo, prefix, workflow):
  self.checkout = root / 'checkout'
  self.checkout.mkdir()
  self.prefix = prefix
  self.git('init', '--quiet', '--template=')
  self.git('config', 'user.name', 'Synthetic Test')
  self.git('config', 'user.email', 'test@example.invalid')
  self.git('config', 'core.autocrlf', 'false')
  self.git('remote', 'add', 'origin', 'https://github.com/HatimTheDream/' + repo + '.git')
  common = ('package-lock.json', 'scripts/host.mjs', 'scripts/candidate.mjs',
            'scripts/update-app-archive.py', 'scripts/retain-ci-candidate.py',
            *('deploy/update-runner/' + name for name in (
                'install.py', 'recovery.py', 'app_dependencies.py', 'codex_log_retention.py',
                'workspace_key.py', 'verify-session-bindings.mjs', 'request_install.py', 'operator_rehearsal.py')))
  for name in common:
   self.put(prefix + name, ('synthetic committed ' + name + '\n').encode())
  self.put(workflow, b'name: synthetic\n')

 def git(self, *args):
  return subprocess.run(['git', '-c', 'maintenance.auto=false', '-c', 'commit.gpgsign=false', *args],
                        cwd=self.checkout, capture_output=True, check=True, timeout=30).stdout

 def put(self, name, raw):
  path = self.checkout / name
  path.parent.mkdir(parents=True, exist_ok=True)
  path.write_bytes(raw)

 def commit(self, schema, scripts=None):
  package = {'edition3': {'schemaVersion': schema}, 'scripts': scripts or {}}
  self.put(self.prefix + 'package.json', json.dumps(package).encode())
  self.git('add', '--force', '.')
  self.git('commit', '--quiet', '-m', 'Synthetic capture fixture')
  return self.git('rev-parse', 'HEAD').decode().strip()


class FrozenCommandSource(unittest.TestCase):
 def test_optional_command_is_read_from_exact_git_commit_and_absence_is_not_invented(self):
  c = load('artifact_primitives', ROOT / 'scripts/release-artifact-primitives.py')
  repo = 'Nova-Dream-Public'
  for command, filename in [('release:deliver', 'scripts/release-deliver.mjs'), ('quality', 'scripts/quality.mjs')]:
   with self.subTest(command=command), tempfile.TemporaryDirectory(prefix='nova-source-policy-') as temporary:
    root = pathlib.Path(temporary).resolve()
    fixture = FrozenGitFixture(root, repo, '', '.github/workflows/quality.yml')
    scripts = {command: 'node ' + filename}
    fixture.put(filename, b'present but not enabled')
    disabled = fixture.commit(55)
    (fixture.checkout / filename).unlink()
    missing = fixture.commit(55, scripts)
    fixture.put(filename, b'exact committed source')
    enabled = fixture.commit(55, scripts)
    fixture.put(filename, b'uncommitted mutation must never be captured')

    def capture(commit):
     return c.frozen_source(repo, commit, 'git', checkout=fixture.checkout, output_root=root, committed_only=True)

    source, bound = capture(disabled)
    self.assertNotIn(filename, bound)
    self.assertFalse((source / filename).exists())
    with self.assertRaisesRegex(RuntimeError, '^incomplete-frozen-tree$'):
     capture(missing)
    self.assertFalse((root / ('frozen-source-' + repo + '-' + missing)).exists())
    source, bound = capture(enabled)
    self.assertEqual((source / filename).read_bytes(), b'exact committed source')
    self.assertEqual(bound[filename]['sha256'], hashlib.sha256(b'exact committed source').hexdigest())


class FrozenMigrationSource(unittest.TestCase):
 def test_actual_git_capture_preserves_legacy_and_requires_complete_schema60_closure(self):
  c=load('migration_artifact_primitives',ROOT/'scripts/release-artifact-primitives.py')
  helpers=('hosted_retained_configuration.py','local-retained-configuration.mjs',
           'hosted_retained_catalog.py','hosted-retained-catalog.mjs')
  for repo,prefix,workflow in (('Nova-Dream','edition3/','.github/workflows/nova-release.yml'),
                               ('Nova-Dream-Public','','.github/workflows/quality.yml')):
   with self.subTest(repository=repo), tempfile.TemporaryDirectory(prefix='nova-frozen-migration-') as temporary:
    root=pathlib.Path(temporary).resolve()
    fixture=FrozenGitFixture(root,repo,prefix,workflow)
    checkout,put,commit=fixture.checkout,fixture.put,fixture.commit
    legacy=commit(55)
    _,bound=c.frozen_source(repo,legacy,'git',checkout=checkout,output_root=root,committed_only=True)
    self.assertFalse(any('deploy/update-runner/'+name in bound for name in helpers))
    for missing in helpers:
     for name in helpers:put(prefix+'deploy/update-runner/'+name,('exact '+name+'\n').encode())
     (checkout/(prefix+'deploy/update-runner/'+missing)).unlink()
     incomplete=commit(60)
     with self.assertRaisesRegex(RuntimeError,'^incomplete-frozen-tree$'):
      c.frozen_source(repo,incomplete,'git',checkout=checkout,output_root=root,committed_only=True)
     self.assertFalse((root/('frozen-source-'+repo+'-'+incomplete)).exists())
    for name in helpers:put(prefix+'deploy/update-runner/'+name,('exact '+name+'\n').encode())
    complete=commit(60)
    for name in helpers:put(prefix+'deploy/update-runner/'+name,b'uncommitted mutation must never be captured')
    source,bound=c.frozen_source(repo,complete,'git',checkout=checkout,output_root=root,committed_only=True)
    for name in helpers:
     relative='deploy/update-runner/'+name;expected=('exact '+name+'\n').encode()
     self.assertEqual((source/relative).read_bytes(),expected)
     self.assertEqual(bound[relative],{'path':prefix+relative,'sha256':hashlib.sha256(expected).hexdigest()})
    self.assertEqual(c.frozen_source(repo,complete,'git',checkout=checkout,output_root=root,committed_only=True),(source,bound))

if __name__=='__main__':unittest.main()
