import importlib.util,pathlib,unittest
from unittest.mock import patch
ROOT=pathlib.Path(__file__).resolve().parents[1]
spec=importlib.util.spec_from_file_location('operator_ci',ROOT/'scripts/release-operator-ci.py')
M=importlib.util.module_from_spec(spec);spec.loader.exec_module(M)
class OperatorCiTests(unittest.TestCase):
 def fixture(self):
  source={'repository':'HatimTheDream/Nova-Dream','branch':'codex/operator-continuation-31','commit':'a'*40,'root':'/synthetic/operator'}
  request={'format':1,'source':source,'runId':123,'tools':{'synthetic':True}}
  run={'id':123,'run_attempt':1,'head_sha':'a'*40,'head_branch':source['branch'],'event':'push','path':'.github/workflows/operator-continuation-quality.yml','name':'Operator continuation quality','status':'completed','conclusion':'success'}
  return request,run,{'total_count':1,'jobs':[{'id':456}]}
 def test_exact_readonly_auth_and_two_api_calls(self):
  request,run,jobs=self.fixture()
  with patch.object(M.D,'credential',return_value='synthetic-token') as credential,patch.object(M.D.C,'api',side_effect=[(200,run),(200,jobs)]) as api:
   self.assertEqual(M.collect(request),{'run':run,'jobs':jobs,'requestedAttempt':1});credential.assert_called_once_with(request['tools'])
   self.assertEqual([c.args[0] for c in api.call_args_list],['/repos/HatimTheDream/Nova-Dream/actions/runs/123','/repos/HatimTheDream/Nova-Dream/actions/runs/123/attempts/1/jobs?per_page=100'])
 def test_speed_branch_has_exact_readonly_quality_evidence_only(self):
  request,run,jobs=self.fixture()
  request['source']['branch']=run['head_branch']='operator/release-speed-4'
  with patch.object(M.D,'credential',return_value='synthetic'),patch.object(M.D.C,'api',side_effect=[(200,run),(200,jobs)]):
   self.assertEqual(M.collect(request)['run'],run)
  request['source']['branch']+='-unreviewed'
  with patch.object(M.D,'credential') as credential:
   with self.assertRaisesRegex(RuntimeError,'operator-ci-source-invalid'):M.collect(request)
   credential.assert_not_called()
 def test_wrong_commit_branch_workflow_event_and_conclusion_refused(self):
  for field,value in [('head_sha','b'*40),('head_branch','main'),('path','other.yml'),('event','pull_request'),('conclusion','failure'),('run_attempt',None)]:
   with self.subTest(field=field):
    request,run,jobs=self.fixture();run[field]=value
    with patch.object(M.D,'credential',return_value='synthetic'),patch.object(M.D.C,'api',return_value=(200,run)):
     with self.assertRaisesRegex(RuntimeError,'exact-success'):M.collect(request)
 def test_api_failure_and_ambiguous_jobs_refused(self):
  for replies in [[(404,{})],[(200,self.fixture()[1]),(200,{'total_count':2,'jobs':[{},{}]})]]:
   with patch.object(M.D,'credential',return_value='synthetic'),patch.object(M.D.C,'api',side_effect=replies):
    with self.assertRaises(RuntimeError):M.collect(self.fixture()[0])
 def test_unknown_repository_never_asks_for_credential(self):
  request,_,_=self.fixture();request['source']['repository']='Other/Repository'
  with patch.object(M.D,'credential') as credential:
   with self.assertRaises(RuntimeError):M.collect(request)
   credential.assert_not_called()
 def test_exact_new_operator_branch_uses_same_authenticated_run_contract(self):
  request,run,jobs=self.fixture();request['source']['branch']='operator/prejournal-c494-r2';run['head_branch']=request['source']['branch']
  with patch.object(M.D,'credential',return_value='synthetic'),patch.object(M.D.C,'api',side_effect=[(200,run),(200,jobs)]):
   self.assertEqual(M.collect(request),{'run':run,'jobs':jobs,'requestedAttempt':1})
  run['head_branch']='codex/operator-continuation-31'
  with patch.object(M.D,'credential',return_value='synthetic'),patch.object(M.D.C,'api',return_value=(200,run)):
   with self.assertRaisesRegex(RuntimeError,'exact-success'):M.collect(request)
 def test_unlisted_branch_refused_before_credential(self):
  for branch in ('main','operator/prejournal-other','operator/prejournal-c494-r1-extra','operator/publication-continuation-r1-extra','operator/publication-storage-successor-r1-extra','operator/publication-storage-successor-r2','operator/browser-window-recovery-r1-extra','operator/browser-window-recovery-r2','operator/browser-postinstall-recovery-r2','operator/browser-postinstall-recovery-r1-extra'):
   request,_,_=self.fixture();request['source']['branch']=branch
   with patch.object(M.D,'credential') as credential:
    with self.assertRaisesRegex(RuntimeError,'source-invalid'):M.collect(request)
    credential.assert_not_called()
 def test_publication_operator_requires_its_exact_authenticated_success(self):
  request,run,jobs=self.fixture();request['source']['branch']='operator/publication-continuation-r1';run['head_branch']=request['source']['branch']
  with patch.object(M.D,'credential',return_value='synthetic'),patch.object(M.D.C,'api',side_effect=[(200,run),(200,jobs)]) as api:
   self.assertEqual(M.collect(request),{'run':run,'jobs':jobs,'requestedAttempt':1});self.assertEqual(api.call_count,2)
  run['head_branch']='main'
  with patch.object(M.D,'credential',return_value='synthetic'),patch.object(M.D.C,'api',return_value=(200,run)):
   with self.assertRaisesRegex(RuntimeError,'exact-success'):M.collect(request)
 def test_storage_successor_operator_retains_exact_authenticated_run_contract(self):
  for repository in ('HatimTheDream/Nova-Dream','HatimTheDream/Nova-Dream-Public'):
   with self.subTest(repository=repository):
    request,run,jobs=self.fixture();request['source'].update(repository=repository,branch='operator/publication-storage-successor-r1');run['head_branch']=request['source']['branch']
    with patch.object(M.D,'credential',return_value='synthetic') as credential,patch.object(M.D.C,'api',side_effect=[(200,run),(200,jobs)]) as api:
     self.assertEqual(M.collect(request),{'run':run,'jobs':jobs,'requestedAttempt':1});credential.assert_called_once_with(request['tools'])
     self.assertEqual([c.args[0] for c in api.call_args_list],['/repos/'+repository+'/actions/runs/123','/repos/'+repository+'/actions/runs/123/attempts/1/jobs?per_page=100'])
    for field,value in [('head_branch','operator/publication-continuation-r1'),('head_sha','b'*40),('id',124),('path','other.yml'),('event','pull_request'),('conclusion','failure')]:
     with self.subTest(repository=repository,field=field):
      changed=dict(run);changed[field]=value
      with patch.object(M.D,'credential',return_value='synthetic'),patch.object(M.D.C,'api',return_value=(200,changed)) as api:
       with self.assertRaisesRegex(RuntimeError,'exact-success'):M.collect(request)
       self.assertEqual(api.call_count,1)
 def test_browser_window_recovery_retains_exact_authenticated_run_contract(self):
  for repository in ('HatimTheDream/Nova-Dream','HatimTheDream/Nova-Dream-Public'):
   with self.subTest(repository=repository):
    request,run,jobs=self.fixture();request['source'].update(repository=repository,branch='operator/browser-window-recovery-r1');run['head_branch']=request['source']['branch']
    with patch.object(M.D,'credential',return_value='synthetic') as credential,patch.object(M.D.C,'api',side_effect=[(200,run),(200,jobs)]) as api:
     self.assertEqual(M.collect(request),{'run':run,'jobs':jobs,'requestedAttempt':1});credential.assert_called_once_with(request['tools'])
     self.assertEqual([c.args[0] for c in api.call_args_list],['/repos/'+repository+'/actions/runs/123','/repos/'+repository+'/actions/runs/123/attempts/1/jobs?per_page=100'])
    for field,value in [('head_branch','operator/publication-continuation-r1'),('head_sha','b'*40),('id',124),('path','other.yml'),('event','pull_request'),('conclusion','failure')]:
     with self.subTest(repository=repository,field=field):
      changed=dict(run);changed[field]=value
      with patch.object(M.D,'credential',return_value='synthetic'),patch.object(M.D.C,'api',return_value=(200,changed)) as api:
       with self.assertRaisesRegex(RuntimeError,'exact-success'):M.collect(request)
       self.assertEqual(api.call_count,1)
 def test_postinstall_browser_recovery_retains_exact_authenticated_run_contract(self):
  for repository in ('HatimTheDream/Nova-Dream','HatimTheDream/Nova-Dream-Public'):
   with self.subTest(repository=repository):
    request,run,jobs=self.fixture();request['source'].update(repository=repository,branch='operator/browser-postinstall-recovery-r1');run['head_branch']=request['source']['branch']
    with patch.object(M.D,'credential',return_value='synthetic') as credential,patch.object(M.D.C,'api',side_effect=[(200,run),(200,jobs)]) as api:
     self.assertEqual(M.collect(request),{'run':run,'jobs':jobs,'requestedAttempt':1});credential.assert_called_once_with(request['tools'])
     self.assertEqual([c.args[0] for c in api.call_args_list],['/repos/'+repository+'/actions/runs/123','/repos/'+repository+'/actions/runs/123/attempts/1/jobs?per_page=100'])
    for field,value in [('head_branch','operator/publication-continuation-r1'),('head_sha','b'*40),('id',124),('path','other.yml'),('event','pull_request'),('conclusion','failure')]:
     with self.subTest(repository=repository,field=field):
      changed=dict(run);changed[field]=value
      with patch.object(M.D,'credential',return_value='synthetic'),patch.object(M.D.C,'api',return_value=(200,changed)) as api:
       with self.assertRaisesRegex(RuntimeError,'exact-success'):M.collect(request)
       self.assertEqual(api.call_count,1)
 def test_bundle_prewrite_requires_the_exact_operator_branch_on_both_histories(self):
  for repo in ('HatimTheDream/Nova-Dream','HatimTheDream/Nova-Dream-Public'):
   request,run,jobs=self.fixture()
   request['source'].update(repository=repo,branch='operator/verified-bundle-prewrite')
   run['head_branch']=request['source']['branch']
   with patch.object(M.D,'credential',return_value='synthetic'),patch.object(M.D.C,'api',side_effect=[(200,run),(200,jobs)]):
    self.assertEqual(M.collect(request)['run'],run)
   request['source']['branch']+='-different'
   with patch.object(M.D,'credential') as credential:
    with self.assertRaisesRegex(RuntimeError,'source-invalid'):M.collect(request)
    credential.assert_not_called()
if __name__=='__main__':unittest.main()
