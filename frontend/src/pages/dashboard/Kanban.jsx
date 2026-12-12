import {useCallback,useEffect,useState} from 'react';
import {useNavigate} from 'react-router-dom';
import {apiFetch} from '../../lib/api';

export default function Kanban({user}){
  const readOnly=user?.role==='Viewer';
  const navigate=useNavigate();
  const [boards,setBoards]=useState([]);
  const [workspaces,setWorkspaces]=useState([]);
  const [workspaceId,setWorkspaceId]=useState('');
  const [workspaceLoading,setWorkspaceLoading]=useState(true);
  const [title,setTitle]=useState('');
  const [message,setMessage]=useState('');
  const [loading,setLoading]=useState(true);
  const [saving,setSaving]=useState(false);

  const load=useCallback(async()=>{
    try{
      const response=await apiFetch('/api/kanban/boards');
      const data=await response.json().catch(()=>({}));
      if(response.status===401){navigate('/login');return;}
      if(!response.ok)throw new Error(data.message||'Unable to load boards.');
      if(data.success)setBoards(data.boards||[]);
      setMessage('');
    }catch(error){setMessage(error.message||'Unable to load boards.');}
    finally{setLoading(false);}
  },[navigate]);

  // eslint-disable-next-line react-hooks/set-state-in-effect -- Route entry starts async API fetches; state updates follow network responses.
  useEffect(()=>{void load();},[load]);

  useEffect(()=>{
    let active=true;
    apiFetch('/api/workspaces')
      .then(async response=>{
        const data=await response.json().catch(()=>({}));
        if(response.status===401){navigate('/login');return;}
        if(!response.ok)throw new Error(data.message||'Unable to load workspaces.');
        if(active)setWorkspaces((data.workspaces||[]).filter(item=>['Owner','Admin','Editor'].includes(item.role)));
      })
      .catch(error=>{if(active)setMessage(error.message||'Unable to load workspaces.');})
      .finally(()=>{if(active)setWorkspaceLoading(false);});
    return()=>{active=false;};
  },[navigate]);

  const create=async event=>{
    event.preventDefault();
    if(!title.trim()||saving)return;
    setSaving(true);
    try{
      const response=await apiFetch('/api/kanban/boards',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({title:title.trim(),...(workspaceId?{workspaceId}:{})})});
      const data=await response.json().catch(()=>({}));
      if(response.status===401){navigate('/login');return;}
      if(!response.ok)throw new Error(data.message||'Unable to create board.');
      setTitle('');
      setWorkspaceId('');
      await load();
    }catch(error){setMessage(error.message||'Unable to create board.');}
    finally{setSaving(false);}
  };

  return <main style={{padding:24,maxWidth:1200,margin:'0 auto'}}>
    <h2>📌 My Boards</h2>
    {message&&<p role="alert" style={{background:'#fee2e2',color:'#991b1b',padding:10,borderRadius:8}}>{message}</p>}
    {readOnly&&<p role="status" style={{background:'#eff6ff',color:'#1e40af',padding:10,borderRadius:8}}>Viewer access is read-only. You can browse boards but cannot create or change them.</p>}
    {!readOnly&&<form onSubmit={create} style={{display:'grid',gridTemplateColumns:'minmax(180px,1fr) minmax(180px,0.8fr) auto',gap:8,marginBottom:20,alignItems:'center'}}>
      <input aria-label="New board title" required maxLength={100} value={title} onChange={event=>setTitle(event.target.value)} placeholder="New board title…" style={{padding:10,borderRadius:8,border:'1px solid #cbd5e1',minWidth:0,width:'100%',boxSizing:'border-box'}}/>
      <label style={{display:'grid',gap:4,fontSize:12,color:'#475569'}}>Workspace (optional)
        <select aria-label="Board workspace" value={workspaceId} onChange={event=>setWorkspaceId(event.target.value)} disabled={workspaceLoading} style={{padding:10,borderRadius:8,border:'1px solid #cbd5e1',background:'#fff',minWidth:0}}>
          <option value="">Personal board</option>
          {workspaces.map(workspace=><option key={workspace._id} value={workspace._id}>{workspace.name} ({workspace.role})</option>)}
        </select>
      </label>
      <button disabled={saving||!title.trim()||(workspaceId&&!workspaces.some(item=>String(item._id)===workspaceId))} type="submit" style={{padding:'10px 20px',background:'#2563eb',color:'#fff',border:'none',borderRadius:8,cursor:'pointer',fontWeight:'bold'}}>{saving?'Creating…':'+ Create Board'}</button>
    </form>}
    {loading&&<p>Loading your boards…</p>}
    {!loading&&boards.length===0&&<p style={{color:'#64748b'}}>No boards yet. Create your first board above.</p>}
    <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fill,minmax(240px,1fr))',gap:16}}>
      {boards.map(board=><button type="button" key={board._id} onClick={()=>navigate('/dashboard/boards/'+board._id)} style={{textAlign:'left',background:board.color||'#2563eb',color:'#fff',padding:20,borderRadius:12,cursor:'pointer',minHeight:120,border:0}}>
        <h3 style={{margin:0}}>{board.title}</h3><p style={{opacity:.85,fontSize:13}}>{board.description||'Open board to manage lists and cards'}</p>{board.workspace&&<span style={{display:'inline-block',fontSize:11,background:'#ffffff30',padding:'3px 7px',borderRadius:12}}>Workspace: {workspaces.find(item=>String(item._id)===String(board.workspace))?.name||'Shared workspace'}</span>}<span style={{fontSize:12,fontWeight:600}}>Open board →</span>
      </button>)}
    </div>
  </main>;
}
