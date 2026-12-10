import {useCallback,useEffect,useMemo,useState} from 'react';
import {useNavigate} from 'react-router-dom';
import {apiFetch} from '../../lib/api';

export default function Kanban({user}){
  const readOnly=user?.role==='Viewer';
  const navigate=useNavigate();
  const [boards,setBoards]=useState([]);
  const [workspaces,setWorkspaces]=useState([]);
  const [createWorkspaceId,setCreateWorkspaceId]=useState('');
  const [filterWorkspaceId,setFilterWorkspaceId]=useState('all');
  const [search,setSearch]=useState('');
  const [workspaceLoading,setWorkspaceLoading]=useState(true);
  const [title,setTitle]=useState('');
  const [message,setMessage]=useState('');
  const [loading,setLoading]=useState(true);
  const [saving,setSaving]=useState(false);

  const workspaceNames=useMemo(()=>new Map(workspaces.map(item=>[String(item._id),item.name])),[workspaces]);
  const creatableWorkspaces=useMemo(()=>workspaces.filter(item=>['Owner','Admin','Editor'].includes(item.role)),[workspaces]);
  const filteredBoards=useMemo(()=>{
    const query=search.trim().toLocaleLowerCase();
    return boards.filter(board=>{
      const boardWorkspace=board.workspace?String(board.workspace):'personal';
      const matchesWorkspace=filterWorkspaceId==='all'||boardWorkspace===filterWorkspaceId;
      const matchesSearch=!query||[board.title,board.description,workspaceNames.get(boardWorkspace)].some(value=>String(value||'').toLocaleLowerCase().includes(query));
      return matchesWorkspace&&matchesSearch;
    });
  },[boards,filterWorkspaceId,search,workspaceNames]);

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
        if(active)setWorkspaces(data.workspaces||[]);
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
      const response=await apiFetch('/api/kanban/boards',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({title:title.trim(),...(createWorkspaceId?{workspaceId:createWorkspaceId}:{})})});
      const data=await response.json().catch(()=>({}));
      if(response.status===401){navigate('/login');return;}
      if(!response.ok)throw new Error(data.message||'Unable to create board.');
      setTitle('');
      setCreateWorkspaceId('');
      setFilterWorkspaceId('all');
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
        <select aria-label="Board workspace" value={createWorkspaceId} onChange={event=>setCreateWorkspaceId(event.target.value)} disabled={workspaceLoading} style={{padding:10,borderRadius:8,border:'1px solid #cbd5e1',background:'#fff',minWidth:0}}>
          <option value="">Personal board</option>
          {creatableWorkspaces.map(workspace=><option key={workspace._id} value={workspace._id}>{workspace.name} ({workspace.role})</option>)}
        </select>
      </label>
      <button disabled={saving||!title.trim()||(createWorkspaceId&&!creatableWorkspaces.some(item=>String(item._id)===createWorkspaceId))} type="submit" style={{padding:'10px 20px',background:'#2563eb',color:'#fff',border:'none',borderRadius:8,cursor:'pointer',fontWeight:'bold'}}>{saving?'Creating…':'+ Create Board'}</button>
    </form>}
    <section aria-label="Board filters" style={{display:'grid',gridTemplateColumns:'minmax(180px,1fr) minmax(180px,0.8fr)',gap:10,marginBottom:16}}>
      <label style={{display:'grid',gap:4,fontSize:12,color:'#475569'}}>Search boards
        <input aria-label="Search boards" type="search" value={search} onChange={event=>setSearch(event.target.value)} placeholder="Search title, description or workspace…" style={{padding:10,borderRadius:8,border:'1px solid #cbd5e1',minWidth:0}}/>
      </label>
      <label style={{display:'grid',gap:4,fontSize:12,color:'#475569'}}>Show boards
        <select aria-label="Filter boards by workspace" value={filterWorkspaceId} onChange={event=>setFilterWorkspaceId(event.target.value)} style={{padding:10,borderRadius:8,border:'1px solid #cbd5e1',background:'#fff',minWidth:0}}>
          <option value="all">All boards</option>
          <option value="personal">Personal boards</option>
          {workspaces.map(workspace=><option key={workspace._id} value={String(workspace._id)}>{workspace.name} ({workspace.role})</option>)}
        </select>
      </label>
    </section>
    {!loading&&boards.length>0&&<p role="status" aria-live="polite" style={{fontSize:13,color:'#64748b',margin:'0 0 12px'}}>{filteredBoards.length} of {boards.length} {boards.length===1?'board':'boards'}</p>}
    {loading&&<p>Loading your boards…</p>}
    {!loading&&boards.length===0&&<p style={{color:'#64748b'}}>No boards yet. Create your first board above.</p>}
    {!loading&&boards.length>0&&filteredBoards.length===0&&<div role="status" style={{padding:18,border:'1px dashed #cbd5e1',borderRadius:10,color:'#64748b'}}>No boards match these filters. <button type="button" onClick={()=>{setSearch('');setFilterWorkspaceId('all');}} style={{border:0,background:'transparent',color:'#2563eb',cursor:'pointer',fontWeight:600}}>Clear filters</button></div>}
    <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fill,minmax(240px,1fr))',gap:16}}>
      {filteredBoards.map(board=>{
        const workspaceName=board.workspace?workspaceNames.get(String(board.workspace)):'';
        return <button type="button" key={board._id} onClick={()=>navigate('/dashboard/boards/'+board._id)} style={{textAlign:'left',background:board.color||'#2563eb',color:'#fff',padding:20,borderRadius:12,cursor:'pointer',minHeight:120,border:0}}>
          <h3 style={{margin:0}}>{board.title}</h3><p style={{opacity:.85,fontSize:13}}>{board.description||'Open board to manage lists and cards'}</p>{board.workspace&&<span style={{display:'inline-block',fontSize:11,background:'#ffffff30',padding:'3px 7px',borderRadius:12}}>Workspace: {workspaceName||'Shared workspace'}</span>}<span style={{display:'block',fontSize:12,fontWeight:600,marginTop:8}}>Open board →</span>
        </button>;
      })}
    </div>
  </main>;
}
