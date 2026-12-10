import {useCallback,useEffect,useState} from 'react';
import {useNavigate} from 'react-router-dom';
import {apiFetch} from '../../lib/api';

const panel={background:'#fff',border:'1px solid #e2e8f0',borderRadius:14,padding:18,color:'#0f172a',boxShadow:'0 2px 8px #0f172a0a'};
const field={width:'100%',boxSizing:'border-box',padding:10,border:'1px solid #cbd5e1',borderRadius:8,font:'inherit',fontSize:14};
const primary={padding:'10px 14px',background:'#2563eb',color:'#fff',border:0,borderRadius:8,cursor:'pointer',fontWeight:600};
const roles=['Admin','Editor','Commenter','Viewer'];

export default function Workspaces(){
  const navigate=useNavigate();
  const [workspaces,setWorkspaces]=useState([]);
  const [activeId,setActiveId]=useState('');
  const [members,setMembers]=useState([]);
  const [name,setName]=useState('');
  const [email,setEmail]=useState('');
  const [inviteRole,setInviteRole]=useState('Editor');
  const [loading,setLoading]=useState(true);
  const [saving,setSaving]=useState(false);
  const [message,setMessage]=useState('');
  const [error,setError]=useState('');

  const request=useCallback(async(path,options={})=>{
    const response=await apiFetch(path,options);
    const data=await response.json().catch(()=>({}));
    if(response.status===401){navigate('/login');throw new Error('Your session expired. Please sign in again.');}
    if(!response.ok)throw new Error(data.message||'The request could not be completed.');
    return data;
  },[navigate]);

  const loadWorkspaces=useCallback(async(preferredId)=>{
    const data=await request('/api/workspaces');
    const items=data.workspaces||[];
    setWorkspaces(items);
    const nextId=preferredId||activeId;
    const selected=items.find(item=>String(item._id)===String(nextId))||items[0];
    setActiveId(selected?String(selected._id):'');
    if(!selected)setMembers([]);
    return selected;
  },[activeId,request]);

  const loadMembers=useCallback(async(id)=>{
    if(!id){setMembers([]);return;}
    const data=await request('/api/workspaces/'+encodeURIComponent(id)+'/members');
    setMembers(data.members||[]);
  },[request]);

  useEffect(()=>{
    let active=true;
    request('/api/workspaces')
      .then(data=>{
        if(!active)return;
        const items=data.workspaces||[];
        setWorkspaces(items);
        if(items[0])setActiveId(String(items[0]._id));
      })
      .catch(err=>{if(active)setError(err.message);})
      .finally(()=>{if(active)setLoading(false);});
    return()=>{active=false;};
  },[request]);

  useEffect(()=>{
    let active=true;
    if(!activeId){setMembers([]);return()=>{active=false;};}
    request('/api/workspaces/'+encodeURIComponent(activeId)+'/members')
      .then(data=>{if(active)setMembers(data.members||[]);})
      .catch(err=>{if(active)setError(err.message);});
    return()=>{active=false;};
  },[activeId,request]);

  const selected=workspaces.find(item=>String(item._id)===String(activeId));
  const canManage=selected?.role==='Owner'||selected?.role==='Admin';

  const createWorkspace=async event=>{
    event.preventDefault();
    if(!name.trim()||saving)return;
    setSaving(true);setError('');setMessage('');
    try{
      const data=await request('/api/workspaces',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name:name.trim()})});
      setName('');
      await loadWorkspaces(String(data.workspace._id));
      setMessage('Workspace created.');
    }catch(err){setError(err.message);}
    finally{setSaving(false);}
  };

  const sendInvite=async event=>{
    event.preventDefault();
    if(!email.trim()||saving||!selected)return;
    setSaving(true);setError('');setMessage('');
    try{
      const data=await request('/api/workspaces/'+encodeURIComponent(activeId)+'/invitations',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:email.trim(),role:inviteRole})});
      setEmail('');setMessage(data.message||'Invitation sent.');await loadMembers(activeId);
    }catch(err){setError(err.message);}
    finally{setSaving(false);}
  };

  const changeRole=async(member,role)=>{
    if(!selected||!member.user?._id)return;
    setError('');setMessage('');
    try{
      await request('/api/workspaces/'+encodeURIComponent(activeId)+'/members/'+encodeURIComponent(member.user._id),{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({role})});
      await loadMembers(activeId);setMessage('Member role updated.');
    }catch(err){setError(err.message);}
  };

  const removeMember=async member=>{
    if(!selected||!member.user?._id)return;
    const self=selected.role!=='Owner'&&String(member.user._id)===String(selected.currentUserId);
    if(!window.confirm(self?'Leave this workspace?':'Remove this member from the workspace?'))return;
    setError('');setMessage('');
    try{
      await request('/api/workspaces/'+encodeURIComponent(activeId)+'/members/'+encodeURIComponent(member.user._id),{method:'DELETE'});
      if(self){await loadWorkspaces();setMessage('You left the workspace.');}
      else{await loadMembers(activeId);setMessage('Member removed.');}
    }catch(err){setError(err.message);}
  };

  return <main style={{padding:24,maxWidth:1120,margin:'0 auto',textAlign:'left'}}>
    <div style={{display:'flex',justifyContent:'space-between',gap:12,alignItems:'center',flexWrap:'wrap',marginBottom:20}}>
      <div><h2>Workspace settings</h2><p style={{color:'#64748b',fontSize:14}}>Organize teams, invite collaborators and control workspace access.</p></div>
      <button type="button" onClick={()=>navigate('/dashboard')} style={{...primary,background:'#e2e8f0',color:'#0f172a'}}>← All boards</button>
    </div>
    {error&&<p role="alert" style={{background:'#fee2e2',color:'#991b1b',padding:12,borderRadius:8,marginBottom:12}}>{error}</p>}
    {message&&<p role="status" aria-live="polite" style={{background:'#dcfce7',color:'#166534',padding:12,borderRadius:8,marginBottom:12}}>{message}</p>}
    <div style={{display:'grid',gridTemplateColumns:'minmax(230px,0.8fr) minmax(0,1.7fr)',gap:16,alignItems:'start'}}>
      <section style={panel}>
        <h3 style={{margin:'0 0 12px'}}>Your workspaces</h3>
        {loading?<p>Loading workspaces…</p>:workspaces.length===0?<p style={{color:'#64748b',fontSize:14}}>No workspaces yet. Create one to start collaborating.</p>:<div style={{display:'grid',gap:8,marginBottom:16}}>
          {workspaces.map(item=><button type="button" key={item._id} onClick={()=>{setActiveId(String(item._id));setError('');setMessage('');}} aria-pressed={String(item._id)===activeId} style={{textAlign:'left',padding:12,borderRadius:9,border:String(item._id)===activeId?'2px solid #2563eb':'1px solid #e2e8f0',background:String(item._id)===activeId?'#eff6ff':'#fff',cursor:'pointer'}}>
            <strong style={{display:'block',color:'#0f172a'}}>{item.name}</strong><small style={{color:'#64748b'}}>{item.role} · {item.members?.length||0} members</small>
          </button>)}
        </div>}
        <form onSubmit={createWorkspace} style={{borderTop:'1px solid #e2e8f0',paddingTop:14,display:'grid',gap:8}}>
          <label htmlFor="workspace-name" style={{fontSize:13,fontWeight:600}}>Create a workspace</label>
          <input id="workspace-name" required minLength={2} maxLength={100} value={name} onChange={e=>setName(e.target.value)} placeholder="e.g. Product Team" style={field}/>
          <button type="submit" disabled={saving||name.trim().length<2} style={primary}>{saving?'Please wait…':'Create workspace'}</button>
        </form>
      </section>

      <section style={{display:'grid',gap:16}}>
        {!selected?<div style={panel}><h3 style={{marginTop:0}}>Workspace members</h3><p style={{color:'#64748b'}}>Select or create a workspace to manage its members.</p></div>:<>
          <div style={panel}>
            <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',gap:12,flexWrap:'wrap'}}>
              <div><h3 style={{margin:'0 0 4px'}}>{selected.name}</h3><p style={{color:'#64748b',fontSize:13}}>Your access: <strong>{selected.role}</strong></p></div>
              <span style={{fontSize:12,padding:'5px 9px',borderRadius:20,background:'#eff6ff',color:'#1d4ed8'}}>{members.length} members</span>
            </div>
          </div>
          {canManage&&<form onSubmit={sendInvite} style={{...panel,display:'grid',gridTemplateColumns:'minmax(160px,1fr) 150px auto',gap:8,alignItems:'end'}}>
            <label style={{fontSize:13,fontWeight:600}}>Invite an existing account<input type="email" required maxLength={254} value={email} onChange={e=>setEmail(e.target.value)} placeholder="teammate@example.com" style={{...field,display:'block',marginTop:6}}/></label>
            <label style={{fontSize:13,fontWeight:600}}>Workspace role<select value={inviteRole} onChange={e=>setInviteRole(e.target.value)} style={{...field,display:'block',marginTop:6}}>{roles.filter(role=>selected.role==='Owner'||role!=='Admin').map(role=><option key={role}>{role}</option>)}</select></label>
            <button type="submit" disabled={saving||!email.trim()} style={primary}>Send invite</button>
            <p style={{gridColumn:'1/-1',fontSize:12,color:'#64748b'}}>Invitations are email-bound, expire after seven days and can only be accepted by the invited signed-in account.</p>
          </form>}
          <section style={panel}>
            <h3 style={{margin:'0 0 12px'}}>Members and permissions</h3>
            <div style={{display:'grid',gap:0}}>
              {members.map(member=>{
                const isOwner=member.role==='Owner';
                const displayName=member.user?.fullName||member.user?.email||'Workspace member';
                return <div key={member.user?._id||displayName} style={{display:'grid',gridTemplateColumns:'minmax(0,1fr) 130px auto',gap:10,alignItems:'center',padding:'12px 0',borderTop:'1px solid #e2e8f0'}}>
                  <div style={{minWidth:0}}><strong style={{display:'block',fontSize:14,color:'#0f172a'}}>{displayName}</strong><small style={{color:'#64748b',overflowWrap:'anywhere'}}>{member.user?.email||''}</small></div>
                  {canManage&&!isOwner?<select aria-label={'Role for '+displayName} value={member.role} onChange={e=>changeRole(member,e.target.value)} style={field}>{roles.filter(role=>selected.role==='Owner'||role!=='Admin').map(role=><option key={role}>{role}</option>)}</select>:<span style={{fontSize:13,color:'#475569'}}>{member.role}</span>}
                  {canManage&&!isOwner?<button type="button" onClick={()=>removeMember(member)} style={{padding:'7px 10px',border:'1px solid #fecaca',background:'#fff',color:'#b91c1c',borderRadius:7,cursor:'pointer'}}>Remove</button>:<span/>}
                </div>;
              })}
              {members.length===0&&<p style={{color:'#64748b'}}>No member records returned.</p>}
            </div>
          </section>
          <div style={{...panel,fontSize:13}}>
            <strong>Role guide</strong>
            <ul style={{margin:'8px 0 0',paddingLeft:20,color:'#475569',lineHeight:1.7}}>
              <li><b>Owner:</b> full control, including assigning Admins.</li>
              <li><b>Admin:</b> manage members and workspace settings; cannot assign or remove another Admin.</li>
              <li><b>Editor:</b> create and edit boards.</li>
              <li><b>Commenter:</b> view and comment.</li>
              <li><b>Viewer:</b> read-only access.</li>
            </ul>
          </div>
        </>}
      </section>
    </div>
    <style>{'@media(max-width:760px){main>div:nth-of-type(2){grid-template-columns:1fr!important}form[style*="grid-template-columns"]{grid-template-columns:1fr!important}section[style*="grid-template-columns: minmax(0, 1fr) 130px"]{overflow-x:auto}}'}</style>
  </main>;
}
