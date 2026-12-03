import * as THREE from '../vendor/three/three.module.min.js';
import { LANDMARKS, LIGHTING, groundPosition } from './config.js';

const STORIES = [
  {
    id: 'prince', title: '小王子', prompt: '和小王子说话', paper: '山坡上的夕阳', height: .62, aim: .44, range: 3.6,
    lines: ['我把椅子往后挪了一点。太阳落下去，又能看见一次了。', '这一次你坐在这里吧。我想知道，两个人看到的是不是同一个黄昏。'],
    action: '陪坐一会儿',
  },
  {
    id: 'fox', title: '小狐狸', prompt: '和小狐狸说话', paper: '麦子的颜色', height: .45, aim: .32, range: 3.1,
    lines: ['以前麦子熟的时候，我只听见风。', '后来我认得了他的头发。现在风一吹过来，我就知道是金色的声音。'],
    action: '陪坐一会儿',
  },
  {
    id: 'rose', title: '玻璃罩下的玫瑰', prompt: '看看玻璃罩下的玫瑰', paper: '留下一角的玻璃罩', height: .78, aim: .66, range: 4.0,
    lines: ['玻璃罩被悄悄垫高了一点。玫瑰想闻闻今天的风，也想知道麦子是不是又长高了。'],
    action: '听听风铃',
  },
  {
    id: 'plane', title: '飞行员的双翼机', prompt: '查看飞行员的怀表', paper: '停在四点的怀表', height: .64, aim: 1.19, range: 4.6,
    lines: ['机翼下面压着一只铜怀表，指针停在四点。表盖里夹着一小片麦叶，已经干成了金色。'],
  },
  {
    id: 'sundial', title: '四点钟日晷', prompt: '拨动日晷的时辰', paper: '影子走过石盘', height: .64, aim: .67, range: 4.0,
    lines: ['石盘上的影子沿着刻痕慢慢走。拨一次指针，就能听见这个时辰的风。'],
  },
  {
    id: 'letter', title: '远方旅人的信', prompt: '拆开远方旅人的信', paper: '远方旅人的信', height: .54, aim: .54, range: 3.6,
  },
  {
    id: 'b612', title: '天际的 B612', prompt: '抬头看看 B612', height: .69, aim: .83, range: 4.0,
    lines: ['沿着灯笼望向远处，黄昏里悬着一颗小星球。两座火山旁，有一点玫瑰红。'],
  },
];

const guide = [
  ['W A S D / 方向键', '移动'], ['拖动 / 单击场景', '环顾 / 锁定鼠标'],
  ['Shift / Space', '轻跑 / 小跳'], ['C / R', '蹲下 / 回到山坡'],
  ['E / Esc', '互动 / 释放鼠标或关纸笺'],
  ['M', '静音 / 恢复声音'],
];
const STORAGE = 'little-prince-memo-v1';
const collectable = STORIES.filter(story => story.paper);

function savedPapers() {
  try {
    const values = JSON.parse(localStorage.getItem(STORAGE) || '[]');
    if (!Array.isArray(values)) return new Set();
    return new Set(collectable.map(story => story.id).filter(id => values.includes(id)));
  } catch {
    return new Set();
  }
}

function element(tag, text, settings) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (settings) Object.assign(node, settings);
  return node;
}

export function createInteractions(camera, player, audio, { isPlaying, setTime, getTime, focusScene, letterOverlay }) {
  const dialog = document.querySelector('#paper-dialog');
  const tray = document.querySelector('#journal');
  const count = document.querySelector('#journal-count');
  const title = document.querySelector('#paper-title');
  const kicker = document.querySelector('#paper-kicker');
  const body = document.querySelector('#paper-body');
  const actions = document.querySelector('#paper-actions');
  const prompt = document.querySelector('#interaction-prompt');
  const reticle = document.querySelector('#reticle');
  const collected = savedPapers();
  const sensors = STORIES.map(story => {
    const place = LANDMARKS[story.id];
    const center = groundPosition(place.x, place.z, story.height);
    return { story, place, center, area: new THREE.Sphere(center, story.aim) };
  });
  const ray = new THREE.Ray();
  const direction = new THREE.Vector3();
  const toTarget = new THREE.Vector3();
  let targeted;
  let shown = '';
  let focusTarget;

  function anyPaperOpen() {
    return dialog.open || letterOverlay.isActive;
  }

  function showCount() {
    count.textContent = `${collected.size} / ${collectable.length}`;
    tray.setAttribute('aria-label', `故事纸笺，已收集 ${collected.size} 张，共 ${collectable.length} 张`);
  }

  function showPaper(heading, label, contents, buttons = []) {
    if (anyPaperOpen()) return;
    focusTarget = document.activeElement;
    player.clearInput();
    player.releaseLock();
    title.textContent = heading;
    kicker.textContent = label;
    body.replaceChildren(...contents);
    actions.replaceChildren(...buttons);
    dialog.showModal();
  }

  function action(label, run, close = true) {
    const button = element('button', label, { type: 'button' });
    button.addEventListener('click', () => {
      if (close) dialog.close();
      run();
    });
    return button;
  }

  function openJournal() {
    const list = element('ul', '', { className: 'journal-list' });
    for (const story of collectable) {
      const found = collected.has(story.id);
      const row = element('li');
      row.dataset.found = String(found);
      if (story.id === 'letter' && found) {
        const button = element('button', '', { type: 'button', className: 'journal-reopen' });
        button.setAttribute('aria-label', '重读远方旅人的信');
        button.append(element('span', story.paper), element('span', '重读'));
        button.addEventListener('click', () => {
          dialog.close();
          letterOverlay.open(() => tray.focus({ preventScroll: true }));
        });
        row.append(button);
      } else {
        row.append(element('span', found ? story.paper : story.title),
          element('span', found ? '已收集' : '待寻访'));
      }
      list.append(row);
    }
    showPaper('故事纸笺', `已收集 ${collected.size} / ${collectable.length} 张`, [list]);
  }

  function openGuide() {
    const list = element('ul', '', { className: 'guide-keys' });
    const devices = matchMedia('(pointer: coarse)').matches
      ? [['方向按钮', '移动'], ['拖动场景', '环顾'], ['蹲下', '贴近草丛'], ['互动提示', '翻开纸笺'], ['回到山坡', '回到夕阳机位']]
      : guide;
    for (const [keys, label] of devices) {
      const line = element('li');
      line.append(element('kbd', keys), element('span', label));
      list.append(line);
    }
    showPaper('漫步指南', '麦田漫步', [list]);
  }

  function pickStory() {
    if (player.isMovingCamera) return undefined;
    ray.origin.copy(camera.position);
    camera.getWorldDirection(direction);
    ray.direction.copy(direction);
    let best;
    let score = Infinity;
    for (const sensor of sensors) {
      const { place, story, center, area } = sensor;
      const distance = Math.hypot(place.x - camera.position.x, place.z - camera.position.z);
      if (distance > story.range) continue;
      const face = toTarget.copy(center).sub(camera.position).normalize().dot(direction);
      const hit = ray.intersectsSphere(area);
      if (!hit && (distance > 1.48 || (face < -.35 && distance > .76))) continue;
      const candidate = (hit ? 0 : 2.9) + ray.distanceSqToPoint(center) ** .5 * 1.8 + distance * .26;
      if (candidate < score) {
        score = candidate;
        best = story;
      }
    }
    return best;
  }

  function activate() {
    if (!isPlaying() || anyPaperOpen() || player.isMovingCamera) return;
    if (player.isSitting) {
      player.stand();
      return;
    }
    const story = pickStory();
    if (!story) return;
    if (story.paper && !collected.has(story.id)) {
      collected.add(story.id);
      try { localStorage.setItem(STORAGE, JSON.stringify([...collected])); } catch {}
      showCount();
    }
    if (story.id === 'letter') {
      letterOverlay.open(focusScene);
      return;
    }
    const buttons = [];
    if (story.id === 'prince' || story.id === 'fox') {
      buttons.push(action(story.action, () => player.sit()));
    }
    if (story.id === 'rose') buttons.push(action(story.action, () => audio.chime(true), false));
    if (story.id === 'sundial') {
      const next = LIGHTING.find(item => item.minutes > getTime() + 1) || LIGHTING[0];
      buttons.push(action(`拨向${next.label}`, () => {
        setTime(next.minutes);
        audio.chime(true);
      }));
    }
    showPaper(story.title, story.paper || '山坡上的星球', story.lines.map(line => element('p', line)), buttons);
    audio.chime();
  }

  prompt.addEventListener('click', activate);
  tray.addEventListener('click', openJournal);
  document.querySelector('#guide').addEventListener('click', openGuide);
  dialog.addEventListener('close', () => {
    if (letterOverlay.isActive) return;
    if (!isPlaying() && focusTarget instanceof HTMLElement) focusTarget.focus();
    else focusScene();
  });
  window.addEventListener('keydown', event => {
    if (event.code !== 'KeyE' || event.repeat || event.altKey || event.metaKey || event.ctrlKey) return;
    if (letterOverlay.isActive || event.target instanceof HTMLInputElement) return;
    event.preventDefault();
    if (dialog.open) dialog.close();
    else activate();
  });
  showCount();

  return {
    get isOpen() { return anyPaperOpen(); },
    update() {
      const available = isPlaying() && !anyPaperOpen();
      targeted = available && !player.isSitting ? pickStory() : undefined;
      const label = player.isSitting && !player.isMovingCamera ? '起身继续漫步' : targeted?.prompt;
      prompt.hidden = !available || !label;
      reticle.hidden = !available;
      reticle.toggleAttribute('data-focused', Boolean(targeted));
      if (label && shown !== label) {
        prompt.lastElementChild.textContent = label;
        shown = label;
      }
    },
  };
}
