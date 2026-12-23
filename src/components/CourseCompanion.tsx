"use client";

import {useEffect,useState} from 'react';
import type {Board} from '@/app/course/api';
import {scopedKey} from '@/lib/account-scope';
import {companionPreferences,type CompanionPreferences,type PetAction} from '@/lib/companion';
import {classroomHash} from '@/lib/classroom';
import PetCompanion from './planet/PetCompanion';
import styles from './planet/PetCompanion.module.css';

const preferenceKey='modelplanet-companion-v1';

export default function CourseCompanion({b}:{b:Board}){
  const [open,setOpen]=useState(false);
  const [prefs,setPrefs]=useState<CompanionPreferences|null>(null);
  useEffect(()=>{
    function read(){
      let raw=null;
      try{raw=localStorage.getItem(scopedKey(preferenceKey));}catch{}
      const restored=companionPreferences(raw,true);
      setPrefs(restored);
      if(!restored.enabled)setOpen(false);
    }
    read();
    window.addEventListener('storage',read);
    return ()=>window.removeEventListener('storage',read);
  },[b.user.id]);
  if(b.user.role!=='student'||!prefs?.enabled)return null;
  function navigate(action:PetAction){
    if(action.type==='lesson')location.assign('/'+classroomHash('learning','explore',action.id));
    if(action.type==='run')location.assign('/'+classroomHash('experiments'));
  }
  const topic=b.room&&b.lesson?{room:b.room,chapter:b.ch}:{};
  return <div data-course-assistant className={'planet-app '+styles.courseAssistant}>
    <PetCompanion signedIn open={open} onOpen={setOpen} preferences={prefs}
      aiNotice={b.ai_notice} training={false}
      context={{view:'course',lesson_id:null,run_id:null,draft_changed:false,...topic}}
      onAction={navigate} onSettings={()=>location.assign('/'+classroomHash('settings'))}
      onShare={share_context=>{
        const updated={...prefs,share_context};
        setPrefs(updated);
        try{localStorage.setItem(scopedKey(preferenceKey),JSON.stringify(updated));}catch{}
      }}/>
  </div>;
}
