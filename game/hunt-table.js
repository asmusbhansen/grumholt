const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const easing = 'cubic-bezier(.22,.61,.36,1)';
const states = new WeakMap();
const rect = element => element.getBoundingClientRect();

function clone(element) {
    const copy = element.cloneNode(true);
    copy.classList.remove('inn-dragging','inn-landing','inn-destination','inn-over','inn-hidden-for-drag','target');
    for (const node of [copy,...copy.querySelectorAll('*')]) {
        for (const key of ['id','data-gh','data-zone','data-tab','data-piece','data-inspect','data-drops','data-dimmed'])
            node.removeAttribute(key);
    }
    return copy;
}

function layer(state, face, box) {
    const item = document.createElement('div');
    item.className = 'flight';
    item.setAttribute('aria-hidden','true');
    Object.assign(item.style,{width:box.width+'px',height:box.height+'px',left:box.x+'px',top:box.y+'px'});
    const copy=clone(face);
    // The overlay uses viewport coordinates. Give the face its original layout space.
    if (copy.matches('.inn-face,.inn-token,.inn-zoom')) {
        const scale=state.scale || 1;
        copy.style.width=box.width/scale+'px';
        copy.style.height=box.height/scale+'px';
        copy.style.zoom=scale;
    }
    item.append(copy);
    state.overlay.append(item);
    return item;
}

function setHint(node, label) {
    if (node.dataset.label === label) return;
    node.dataset.label=label;
    node.replaceChildren();
    for (const part of label.split(/\b(Hunt|Toast|Recruit)\b/)) {
        if (!['Hunt','Toast','Recruit'].includes(part)) {
            node.append(part);
            continue;
        }
        const icon=document.createElementNS('http://www.w3.org/2000/svg','svg');
        const use=document.createElementNS(icon.namespaceURI,'use');
        icon.classList.add('icon');
        icon.setAttribute('role','img');
        icon.setAttribute('aria-label',part);
        use.setAttribute('href','icons.svg#'+(part==='Toast'?'boast':part.toLowerCase()));
        icon.append(use);
        node.append(icon);
    }
}

function measure(board) {
    const boxes = new Map();
    function save(key,node) {
        if (node) boxes.set(key,{node,box:rect(node),face:clone(node)});
    }
    board.querySelectorAll('[data-anchor]').forEach(n=>save(n.dataset.anchor,n.querySelector('.inn-token') || n));
    board.querySelectorAll('[data-copies]').forEach(n=>{
        for(const id of n.dataset.copies.split(' ').filter(Boolean))
            boxes.set(+id,boxes.get(n.dataset.anchor));
    });
    board.querySelectorAll('.inn-face,.inn-committed button,.inn-held button:has(.inn-token)').forEach(n=>
        save(+n.dataset.piece,n.querySelector('.inn-token') || n));
    const costs=board.querySelector('.inn-recruit [data-costs]');
    if (costs?.dataset.costs) {
        for (const id of costs.dataset.costs.split(' ')) save(+id,costs);
    }
    board.querySelectorAll('[data-trophy]').forEach(n=>save(+n.dataset.trophy,n));
    board.querySelectorAll('[data-count]').forEach(n=>save('count-'+n.dataset.count,n));
    board.querySelectorAll('.inn-group b,.inn-trophy-heading span,.inn-renown b,.inn-trophy-totals b')
        .forEach((n,i)=>save('total-'+i,n));
    save('hand', board.querySelector('.inn-hand'));
    save('contract',board.querySelector('.inn-cost .inn-picture') || board.querySelector('.inn-decision'));
    save('trophy',board.querySelector('.inn-trophy-header'));
    return boxes;
}

function stop(state) {
    for (const animation of state.animations) animation.cancel();
    for (const timer of state.timers) clearTimeout(timer);
    state.animations.clear();
    state.timers.clear();
    state.overlay.replaceChildren();
    for (const node of state.board.querySelectorAll('.inn-landing')) node.classList.remove('inn-landing');
    for (const node of state.counters) delete node.dataset.pendingCount;
    state.counters.clear();
    delete state.board.dataset.moving;
}

function offset(a,b,zoom=1) {
    return 'translate('+((a.x-b.x)/zoom)+'px,'+((a.y-b.y)/zoom)+'px) scale('+
        (a.width/b.width)+','+(a.height/b.height)+')';
}

export function settle(board,moves,revision,opening) {
    const state=states.get(board);
    if (!state) return;
    const old=state.boxes;
    const restart=revision < state.revision || revision===0 && state.revision===0 && !moves.length && !board.querySelector('.inn-committed') && !state.hadPlan;
    state.hadPlan=!!board.querySelector('.inn-committed');
    state.revision=revision;
    stop(state);
    const now=state.boxes=measure(board);
    // Retain the action card face while its name is shown in the recruit heading.
    for (const [id,entry] of now) {
        if (typeof id==='number' && entry.node.closest('.inn-recruit') && old?.has(id))
            entry.face=old.get(id).face;
    }
    const release=state.release;
    state.release=null;
    if (reduced.matches || restart && !release || !old && !opening) return;
    if (opening) {
        moves=[...board.querySelectorAll('.inn-face')].map(n=>({id:+n.dataset.piece,from:'deck',to:n.dataset.area,reveal:true}));
    }
    const before=old || now;
    // Chosen rewards already moved to hand during selection.
    moves=moves.filter(m=>!(m.from==='reveal' && m.to==='hand' && before.get(m.id)?.node.dataset.area==='hand'));
    const animate=(node,frames,duration,delay=0)=>{
        const a=node.animate(frames,{duration,delay,easing,fill:'both'});
        state.animations.add(a);
        return a;
    };
    let end=0;
    function later(ms,fn) {
        state.timers.add(setTimeout(fn,ms));
        end=Math.max(end,ms);
    }
    const moved=new Set(moves.map(m=>m.id));
    const previous=new Map();
    let start=0, last='', checkIndex=0;
    const checks=moves.filter(m=>m.to==='reveal').length;
    const outgoing=moves.filter(m=>m.to==='discard' && m.from==='hand').length;
    const closeAt=Math.max(0,(outgoing-1)*78);
    function travel(face,from,to,delay,duration,flip=false) {
        // Keep the source typography and footer intact while shrinking into a pile.
        const useSource=!flip && face.matches('.inn-face') && to.width < from.width;
        const item=layer(state,face,useSource ? from : to);
        const first=useSource ? 'none' : offset(from,to);
        const last=useSource ? offset(to,from) : 'none';
        animate(item,[{transform:first},{transform:last}],duration,delay);
        if (flip) {
            item.style.visibility='hidden';
            later(delay,()=>item.style.visibility='visible');
        }
        if (flip) {
            const front=item.firstChild;
            const back=document.createElement('div');
            back.className='flight-back';
            item.replaceChildren(back);
            animate(back,[{transform:'rotateY(0)'},{transform:'rotateY(90deg)'}],duration/2,delay);
            later(delay+duration/2,()=>{
                item.replaceChildren(front);
                animate(front,[{transform:'rotateY(-90deg)'},{transform:'rotateY(0)'}],duration/2);
            });
        }
        later(delay+duration,()=>item.remove());
    }
    const discard=board.querySelector('.inn-discard .inn-face');
    const oldTop=[...before.values()].find(x=>x.face.dataset.area==='discard');
    let pile;
    if (moves.some(m=>m.to==='discard'||m.from==='discard')) {
        discard?.classList.add('inn-landing');
        if (oldTop) pile=layer(state,oldTop.face,oldTop.box);
    }
    const countKeys=['deck','hand','discard'];
    if (moves.length && !opening) for (const key of countKeys) {
        const node=now.get('count-'+key).node;
        state.counters.add(node);
        node.dataset.pendingCount=before.get('count-'+key).face.textContent;
    }
    const landingTimes=new Map();
    for (const m of moves) {
        const from=previous.get(m.id) || (m.from==="deck" ? before.get("deck") : before.get(m.id)) || before.get(m.from);
        const target=(m.to==='reveal' && !now.get(m.id)?.face.matches('[data-area=reveal]') ? null : now.get(m.id)) || now.get(m.to);
        if (!from || !target) continue;
        const deal=m.from==='deck';
        const draft=m.from==='inn';
        const toCheck=m.to==='reveal' && !target.face.matches('[data-area=reveal]');
        const duration=deal ? 340 : draft ? 220 : 260;
        if (last==='discard' && m.to!=='discard') start=Math.max(start,end);
        if (last==='reveal' && m.from==='reveal') start=Math.max(start,end+380);
        if (last==='clear' && m.from!=='reveal') start=Math.max(start,end);
        let dest=target.box;
        let face=deal || draft || m.to==='hand' ? target.face : from.face;
        if (toCheck) {
            const slot=now.get('reveal').box;
            dest={...slot.toJSON(),x:slot.x+(checkIndex++-(checks-1)/2)*(slot.width+5)};
            face=document.createElement('div');
            face.className='flight-check';
            face.textContent=m.check;
        } else if (m.to==='discard') {
            dest=discard ? rect(discard) : now.get('discard').box;
        } else if (m.to==='contract' && !target.face.matches('[data-area=contract]')) {
            previous.set(m.id,from);
            continue;
        }
        if (m.to!=='discard' && !toCheck && now.has(m.id)) {
            target.node.classList.add('inn-landing');
            later(start+duration,()=>target.node.classList.remove('inn-landing'));
        }
        landingTimes.set(m.to,start+duration);
        landingTimes.set(m.from,start+duration);
        let origin=release?.id===m.id ? release.box : from.box;
        if (from.node?.matches('[data-costs]')) {
            const size=now.get('discard').box;
            origin={x:origin.x+(origin.width-size.width)/2,y:origin.y+(origin.height-size.height)/2,
                width:size.width,height:size.height};
        }
        travel(face,origin,dest,start,duration,m.reveal);
        const record={box:dest,face};
        previous.set(m.id,record);
        later(start+duration,()=>{
            if (toCheck) record.layer=layer(state,face,dest);
            if (m.to==='discard') {
                pile?.remove();
                const landed=discard && +discard.dataset.piece===m.id ? discard : face;
                pile=layer(state,landed,dest);
                if (landed.matches('.inn-face')) pile.firstChild.dataset.area='discard';
            }
            if (!opening) for (const key of countKeys) {
                if (key==='hand' && before.get(m.id)?.node.matches('[data-costs]')) continue;
                now.get('count-'+key).node.dataset.pendingCount=m[key];
            }
        });
        if (m.from==='reveal') later(start,()=>from.layer?.remove());
        last=m.from==='reveal'?'clear':m.to;
        start+=draft ? 125 : deal ? 85 : 78;
    }
    // Show prior counts without overwriting text nodes owned by Blazor.
    for (const [key,current] of now) {
        if (typeof key!=='string' || !key.startsWith('total-')) continue;
        const prior=before.get(key);
        if (!prior || prior.face.textContent===current.face.textContent) continue;
        const group=current.node.closest('.inn-group');
        const landing=landingTimes.get(group?.dataset.anchor || 'trophy') ?? (group ? 145 : end);
        if (!landing) continue;
        state.counters.add(current.node);
        current.node.dataset.pendingCount=prior.face.textContent;
        later(landing,()=>delete current.node.dataset.pendingCount);
    }
    for (const [id,current] of now) {
        if (typeof id!=='number' || moved.has(id)) continue;
        const prior=before.get(id);
        if (current.node.closest('.inn-recruit') || prior?.node.matches('[data-costs]')) continue;
        const token=current.node.classList.contains('inn-token');
        const origin=release?.id===id ? release.box : prior?.box;
        if (!origin || !current.box.width || origin.x===current.box.x && origin.y===current.box.y && origin.width===current.box.width) continue;
        if (token && prior?.node===current.node && release?.id!==id) continue;
        if (release?.id===id || token && prior) {
            current.node.classList.add('inn-landing');
            travel(current.face,origin,current.box,0,token?145:165);
            later(token?145:165,()=>current.node.classList.remove('inn-landing'));
        } else {
            current.node.style.transformOrigin='top left';
            animate(current.node,[{transform:offset(origin,current.box,state.scale)},{transform:'none'}],token?145:230,closeAt);
            end=Math.max(end,closeAt+(token?145:230));
        }
    }
    if (end) {
        if (moves.length) board.dataset.moving='true';
        later(end+20,()=>stop(state));
    }
}
const attached = new WeakMap();

export function openMenu(dialog) {
    dialog.showModal();
    dialog.querySelector('.inn-log-scroll')?.scrollTo(0, 0);
}
export function closeMenu(dialog) { dialog.close(); }

export function restoreFocus(board, id) {
    board.querySelector('.inn-face[data-inspect="' + id + '"]')?.focus({ preventScroll: true });
}

export function positionZoom(board, focus = false) {
    const zoom = board.querySelector('.inn-zoom');
    if (!zoom || zoom.classList.contains('inn-hidden-for-drag')) return;
    const source = board.querySelector('.inn-face[data-inspect="' + zoom.dataset.zoom + '"]');
    if (!source) return;

    const frame = board.getBoundingClientRect();
    const card = source.getBoundingClientRect();
    const viewport = window.visualViewport;
    const left = Math.max(frame.left, viewport?.offsetLeft ?? 0) + 12;
    const top = Math.max(frame.top, viewport?.offsetTop ?? 0) + 12;
    const right = Math.min(frame.right, (viewport?.offsetLeft ?? 0) + (viewport?.width ?? innerWidth)) - 12;
    const bottom = Math.min(frame.bottom, (viewport?.offsetTop ?? 0) + (viewport?.height ?? innerHeight)) - 12;
    const scale=states.get(board)?.scale || 1;
    const width = Math.max(50, Math.min(300*scale, right - left, (bottom - top) / 1.4));
    const height = width * 1.4;
    const naturalTop = source.dataset.area === 'hand' ? card.bottom - height : card.top;
    const x = Math.max(left, Math.min(right - width, (card.left + card.right - width) / 2));
    const y = Math.max(top, Math.min(bottom - height, naturalTop));
    zoom.style.setProperty('--zoom-width', width / scale + 'px');
    zoom.style.setProperty('--zoom-scale', width / scale / (63.5 * 96 / 25.4));
    zoom.style.left = x / scale + 'px';
    zoom.style.top = y / scale + 'px';
    zoom.classList.add('inn-positioned');
    if (focus) zoom.querySelector('button').focus({ preventScroll: true });
}

export function attach(board, game) {
    detach(board);
    const controller = new AbortController();
    const signal = controller.signal;
    const overlay=document.createElement('div');
    overlay.className='grumholt-table flights';
    overlay.inert=true;
    overlay.setAttribute('aria-hidden','true');
    document.body.append(overlay);
    const state={board,overlay,animations:new Set(),timers:new Set(),counters:new Set()};
    states.set(board,state);
    let verb;
    let drag;
    let touchPress;
    let suppressUntil = 0;
    let ghost;
    let over;
    const invoke = (name, ...args) => game.invokeMethodAsync(name, ...args);
    const zoom = () => board.querySelector('.inn-zoom');

    function clear(suppressClick = false, bounce = false) {
        const previous = drag;
        drag = undefined;
        if (previous && board.hasPointerCapture(previous.pointer)) board.releasePointerCapture(previous.pointer);
        if (suppressClick) suppressUntil = performance.now() + 350;
        verb?.remove();
        if (bounce && ghost && !reduced.matches && previous?.source.isConnected) {
            const item=ghost;
            const source=previous.visual;
            const a=item.animate([{transform:'none'},{transform:offset(previous.home,rect(item))}],{duration:165,easing});
            source.classList.add('inn-landing');
            a.onfinish=()=>{item.remove();source.classList.remove('inn-landing');};
        } else ghost?.remove();
        ghost = undefined;
        over = undefined;
        board.querySelectorAll('.inn-dragging,.inn-destination,.inn-over,.inn-hidden-for-drag').forEach(element => {
            element.classList.remove('inn-dragging', 'inn-destination', 'inn-over', 'inn-hidden-for-drag');
            element.querySelector(':scope > .inn-drop-message')?.remove();
            delete element.dataset.dropLabel;
        });
    }

    function targetAt(x, y) {
        let element = document.elementFromPoint(x, y);
        while (element && element !== board) {
            if (drag.targets.has(element.dataset?.zone)) return element;
            element = element.parentElement;
        }
    }

    function track(event) {
        if (!drag || drag.pointer !== event.pointerId) return;
        if (drag.version !== Number(board.dataset.version)) { clear(drag.active,true); return; }
        if (!drag.active) {
            if (Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < drag.threshold) return;
            drag.active = true;
            board.setPointerCapture(event.pointerId);
            stop(state);
            if (zoom()) {
                zoom().classList.add('inn-hidden-for-drag');
                drag.face?.classList.add('inn-dragging');
            }
            drag.visual.classList.add('inn-dragging');
            for (const zone of board.querySelectorAll('[data-zone]')) {
                if (!drag.targets.has(zone.dataset.zone)) continue;
                zone.dataset.dropLabel = zone.dataset.zone === 'play' ? drag.play : zone.dataset.hint;
                zone.classList.add('inn-destination');
                const hint=document.createElement('span');
                hint.className='inn-drop-message';
                setHint(hint,zone.dataset.dropLabel);
                zone.append(hint);
            }
            ghost=layer(state,drag.visual,drag.home);
            ghost.dataset.gh='drag-face';
            if (drag.visual.dataset.tab) ghost.firstChild.dataset.tab=drag.visual.dataset.tab;
            verb=document.createElement('span');
            verb.className='flight-label';
            overlay.append(verb);
        }
        event.preventDefault();
        ghost.style.left=(event.clientX-drag.x+drag.home.x)+'px';
        ghost.style.top=(event.clientY-drag.y+drag.home.y)+'px';
        const target = targetAt(event.clientX, event.clientY);
        setHint(verb,target?.dataset.dropLabel || drag.hint);
        verb.style.left=Math.max(4,Math.min(innerWidth-verb.offsetWidth-5,rect(ghost).right+8))+'px';
        verb.style.top=Math.max(4,Math.min(innerHeight-40,event.clientY-16))+'px';
        if (over !== target) {
            over?.classList.remove('inn-over');
            target?.classList.add('inn-over');
            over = target;
        }
    }

    board.addEventListener('pointerdown', event => {
        if (board.dataset.moving || !event.isPrimary || event.button !== 0 || drag) return;
        suppressUntil = 0;
        const confirm = event.target.closest('.inn-controls button.inn-primary');
        if (event.pointerType === 'touch' && confirm && !confirm.disabled)
            touchPress = { button: confirm, pointer: event.pointerId, x: event.clientX, y: event.clientY };
        const source = event.target.closest('[data-piece][data-drops]');
        if (!source?.dataset.drops || source.disabled) return;
        const id = Number(source.dataset.piece);
        const face = board.querySelector('.inn-face[data-inspect="' + id + '"]');
        const label = face?.querySelector('.inn-identity strong')?.textContent ||
            source.getAttribute('aria-label') || source.textContent.trim();
        const visual=source.querySelector('.inn-token') || source;
        const targets = new Set(source.dataset.drops.split(' '));
        const play = targets.has('play') && face?.dataset.play;
        const only = targets.size === 1 ? board.querySelector('[data-zone="' + CSS.escape(source.dataset.drops) + '"]') : null;
        drag = { source, face, id, visual, home:rect(visual), hint:play || only?.dataset.hint || label, play, version: Number(board.dataset.version),
            targets, pointer: event.pointerId,
            x: event.clientX, y: event.clientY, threshold: event.pointerType === 'touch' ? 10 : 6 };
    }, { signal });
    window.addEventListener('pointermove', track, { signal, passive: false });
    window.addEventListener('pointerup', event => {
        if (touchPress?.pointer === event.pointerId) {
            const { button, x, y } = touchPress;
            touchPress = undefined;
            const hit = document.elementFromPoint(event.clientX, event.clientY);
            if (!button.disabled && button.contains(hit) && Math.hypot(event.clientX - x, event.clientY - y) < 10) {
                // A captured touch drag can suppress Chromium's next synthesized click.
                suppressUntil = performance.now() + 350;
                button.click();
            }
        }
        if (!drag || drag.pointer !== event.pointerId) return;
        if (!drag.active) { clear(); return; }
        const target = targetAt(event.clientX, event.clientY);
        const { id, version } = drag;
        if (target) state.release={id,box:rect(ghost)};
        clear(true,!target);
        if (target && version === Number(board.dataset.version))
            void invoke('Drop',id,target.dataset.zone,version).then(ok=>{if(!ok) state.release=null;});
    }, { signal });
    function cancelPointer(event) {
        if (drag?.pointer === event.pointerId) clear(drag.active,true);
        if (touchPress?.pointer === event.pointerId) touchPress = undefined;
    }
    window.addEventListener('pointercancel', cancelPointer, { signal });
    board.addEventListener('lostpointercapture', event => {
        if (event.target === board) cancelPointer(event);
    }, { signal });
    window.addEventListener('blur', () => {
        touchPress = undefined;
        clear(drag?.active,true);
    }, { signal });

    board.addEventListener('click', event => {
        if (board.dataset.moving && !event.target.closest('dialog,.inn-mast')) {
            event.preventDefault();
            event.stopImmediatePropagation();
            return;
        }
        if (event.detail !== 0 && performance.now() < suppressUntil) {
            suppressUntil = 0;
            event.preventDefault();
            event.stopImmediatePropagation();
            return;
        }
        if (zoom() && !event.target.closest('[data-inspect]')) {
            event.preventDefault();
            event.stopImmediatePropagation();
            void invoke('CloseInspection', true);
        }
        const row = event.target.closest('.inn-trophy-row summary');
        if (row && !row.parentElement.open) {
            for (const other of board.querySelectorAll('.inn-trophy-row[open]')) other.open = false;
        }
    }, { signal, capture: true });

    window.addEventListener('keydown', event => {
        if (board.dataset.moving && !event.target.closest?.('dialog[open]') && event.key==='Escape') {
            stop(state);
            return;
        }
        if (event.key==='Escape' && drag?.active) {
            event.preventDefault();
            clear(true,true);
            return;
        }
        if (event.defaultPrevented || event.target.closest?.('dialog[open]')) return;
        if (event.key === 'Escape') {
            event.preventDefault();
            if (zoom()) void invoke('CloseInspection', true);
            else void invoke('CancelPlan');
        } else if (zoom() && ['ArrowLeft', 'ArrowRight'].includes(event.key)) {
            const id = zoom().dataset.zoom;
            const source = board.querySelector('.inn-face[data-inspect="' + id + '"]');
            if (!source) return;
            const faces = Array.from(board.querySelectorAll('.inn-face[data-area="' + source.dataset.area + '"]'));
            const next = faces.indexOf(source) + (event.key === 'ArrowLeft' ? -1 : 1);
            event.preventDefault();
            if (faces[next]) void invoke('BrowseInspection', Number(faces[next].dataset.inspect));
        }
    }, { signal });

    const reposition = () => {
        clear();
        stop(state);
        const tablet=innerWidth/innerHeight<1.56;
        state.scale=Math.min(innerWidth/(tablet?1024:1280),innerHeight/(tablet?768:720));
        board.classList.toggle('tablet',tablet);
        overlay.classList.toggle('tablet',tablet);
        board.style.setProperty('--scale',state.scale);
        positionZoom(board);
        if(state.boxes) state.boxes=measure(board);
    };
    reposition();
    window.addEventListener('resize', reposition, { signal });
    window.addEventListener('scroll', () => positionZoom(board), { signal, capture: true, passive: true });
    window.visualViewport?.addEventListener('resize', reposition, { signal });
    window.visualViewport?.addEventListener('scroll', reposition, { signal });
    const layout = matchMedia('(max-width: 880px)');
    layout.addEventListener('change', () => void invoke('SetCompactLayout', layout.matches), { signal });
    if (layout.matches) void invoke('SetCompactLayout', true);
    attached.set(board, () => { clear(); stop(state); overlay.remove(); states.delete(board); controller.abort(); });
}

export function detach(board) {
    attached.get(board)?.();
    attached.delete(board);
}
