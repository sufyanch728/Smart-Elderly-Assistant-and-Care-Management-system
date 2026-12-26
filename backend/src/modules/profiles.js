import { Router } from 'express';
import { all,allIn,get,insert,mapByIds,one,remove,update } from '../db.js';
import { auth,canAccessElderly,canManageElderly,elderlyContext,isStaff,pick,requireFields,roles,scopedAll,wrap,audit,publicUser } from '../shared.js';
const r=Router(); r.use(auth);
const PROFILE_FIELDS=['date_of_birth','address','assistance_requirements','emergency_notes','blood_group'];
const CONTACT_FIELDS=['name','relationship','phone','email','is_emergency_contact','priority'];
async function enrich(p){ const u=await get('users',p.user_id); return {...p,user:publicUser(u),name:u?.name,email:u?.email,phone:u?.phone}; }
r.get('/profiles',wrap(async(req,res)=>{
  const ids=await elderlyContext(req.user);
  const profiles=ids?await allIn('elderly_profiles','id',ids):await all('elderly_profiles');
  const users=await mapByIds('users',profiles.map(p=>p.user_id));
  res.json({profiles:profiles.map(p=>{ const u=users.get(p.user_id); return {...p,user:publicUser(u),name:u?.name,email:u?.email,phone:u?.phone}; })});
}));
r.get('/profiles/:id',wrap(async(req,res)=>{ if(!await canAccessElderly(req.user,req.params.id)) return res.status(403).json({error:'Not allowed to view this profile'}); const p=await get('elderly_profiles',req.params.id); if(!p)return res.status(404).json({error:'Profile not found'}); res.json({profile:await enrich(p)}); }));
// Staff may create a profile for any elderly-role user; an elderly user only for themselves.
r.post('/profiles',roles('admin','coordinator','elderly'),wrap(async(req,res)=>{
  const userId=req.user.role==='elderly'?req.user.id:req.body.user_id;
  if(!userId) return res.status(400).json({error:'Missing required field(s): user_id'});
  const owner=await get('users',userId); if(!owner||owner.role!=='elderly') return res.status(400).json({error:'Profiles can only be created for elderly users'});
  if(await one('elderly_profiles',{user_id:userId})) return res.status(409).json({error:'This user already has an elderly profile'});
  const p=await insert('elderly_profiles',{...pick(req.body,PROFILE_FIELDS),user_id:userId}); await audit(req.user.id,'create','elderly_profiles',p.id,'Elderly profile created'); res.status(201).json({profile:await enrich(p)});
}));
r.put('/profiles/:id',wrap(async(req,res)=>{ if(!await canManageElderly(req.user,req.params.id))return res.status(403).json({error:'Not allowed'}); if(!await get('elderly_profiles',req.params.id))return res.status(404).json({error:'Profile not found'}); const p=await update('elderly_profiles',req.params.id,pick(req.body,PROFILE_FIELDS)); await audit(req.user.id,'update','elderly_profiles',p.id,'Elderly profile updated'); res.json({profile:await enrich(p)}); }));

// Contacts. A contact with user_id links a family account to the elderly profile and grants that
// account access, so only the elderly person themselves or staff may set user_id or link_email,
// and the linked account must be a family-role user. elderly_id can never be changed after creation.
async function linkCheck(req,elderlyId){
  const hasUserId=req.body.user_id!==undefined;
  const hasLinkEmail=req.body.link_email!==undefined&&String(req.body.link_email||'').trim()!=='';
  if(!hasUserId&&!hasLinkEmail) return null;
  const ownElderly=req.user.role==='elderly'&&(await elderlyContext(req.user)).includes(elderlyId);
  if(!isStaff(req.user)&&!ownElderly) return { error:'Only the elderly person or a coordinator/admin can link or unlink a family account' };
  if(hasUserId&&(req.body.user_id===''||req.body.user_id===null)&&!hasLinkEmail) return { user_id:null };
  let u=null;
  if(hasUserId&&req.body.user_id){
    u=await get('users',String(req.body.user_id));
  } else if(hasLinkEmail){
    const targetEmail=String(req.body.link_email).trim().toLowerCase();
    u=(await all('users',{role:'family'})).find(x=>String(x.email||'').trim().toLowerCase()===targetEmail)||null;
  }
  if(!u||u.role!=='family') return { error:'Linked account must be an existing family user', status:400 };
  return { user_id:u.id };
}
r.get('/contacts',wrap(async(req,res)=>{ let rows=await scopedAll(req.user,'family_members'); if(req.query.elderly_id)rows=rows.filter(x=>x.elderly_id===req.query.elderly_id); rows.sort((a,b)=>Number(a.priority||99)-Number(b.priority||99)); res.json({contacts:rows}); }));
r.post('/contacts',wrap(async(req,res)=>{
  const err=requireFields(req.body,['elderly_id','name','relationship','phone']); if(err)return res.status(400).json({error:err});
  if(!await canManageElderly(req.user,req.body.elderly_id))return res.status(403).json({error:'Not allowed'});
  const link=await linkCheck(req,req.body.elderly_id); if(link?.error) return res.status(link.status||403).json({error:link.error});
  const c=await insert('family_members',{is_emergency_contact:'true',priority:'1',...pick(req.body,CONTACT_FIELDS),elderly_id:req.body.elderly_id,...(link||{})});
  await audit(req.user.id,'create','family_members',c.id,'Emergency/family contact added'); res.status(201).json({contact:c});
}));
r.put('/contacts/:id',wrap(async(req,res)=>{
  const old=await get('family_members',req.params.id); if(!old)return res.status(404).json({error:'Contact not found'});
  if(!await canManageElderly(req.user,old.elderly_id))return res.status(403).json({error:'Not allowed'});
  const link=await linkCheck(req,old.elderly_id); if(link?.error) return res.status(link.status||403).json({error:link.error});
  const c=await update('family_members',old.id,{...pick(req.body,CONTACT_FIELDS),...(link||{})});
  await audit(req.user.id,'update','family_members',c.id,'Contact updated'); res.json({contact:c});
}));
r.delete('/contacts/:id',wrap(async(req,res)=>{ const old=await get('family_members',req.params.id); if(!old)return res.status(404).json({error:'Contact not found'}); if(!await canManageElderly(req.user,old.elderly_id))return res.status(403).json({error:'Not allowed'}); await remove('family_members',req.params.id); await audit(req.user.id,'delete','family_members',old.id,'Contact deleted'); res.json({message:'Contact deleted'}); }));

// Caregiver directory: staff see contact details; other roles see only name and specialization.
r.get('/caregivers',wrap(async(req,res)=>{
  const cgs=await all('caregivers'); const users=await mapByIds('users',cgs.map(c=>c.user_id));
  const out=[]; for(const c of cgs){ const u=users.get(c.user_id);
    out.push(isStaff(req.user)||c.user_id===req.user.id ? {...c,user:publicUser(u),name:u?.name,email:u?.email,phone:u?.phone} : {id:c.id,name:u?.name,specialization:c.specialization,availability:c.availability,status:c.status}); }
  res.json({caregivers:out});
}));
r.patch('/caregivers/me/availability',roles('caregiver'),wrap(async(req,res)=>{ const cg=await one('caregivers',{user_id:req.user.id}); if(!cg)return res.status(404).json({error:'Caregiver profile not found'}); const availability=req.body.availability||'available'; if(!['available','busy','offline'].includes(availability))return res.status(400).json({error:'Invalid availability'}); const out=await update('caregivers',cg.id,{availability}); await audit(req.user.id,'availability','caregivers',cg.id,`Availability ${out.availability}`); res.json({caregiver:out}); }));
r.patch('/caregivers/:id',roles('admin','coordinator'),wrap(async(req,res)=>{
  if(!await get('caregivers',req.params.id)) return res.status(404).json({error:'Caregiver not found'});
  const patch=pick(req.body,['specialization','availability','status']);
  if(patch.availability&&!['available','busy','offline'].includes(patch.availability))return res.status(400).json({error:'Invalid availability'});
  if(patch.status&&!['approved','pending_approval','suspended'].includes(patch.status))return res.status(400).json({error:'Invalid caregiver status'});
  const out=await update('caregivers',req.params.id,patch); await audit(req.user.id,'update','caregivers',out.id,'Caregiver updated'); res.json({caregiver:out});
}));
export default r;
