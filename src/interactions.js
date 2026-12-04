import * as THREE from '../vendor/three/three.module.min.js';
import { LANDMARKS, LIGHTING, ROSE_VALLEY, groundPosition } from './config.js?v=9';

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
    id: 'plane', title: '飞行员的双翼机', prompt: '查看飞行员的怀表', paper: '停在四点的怀表', height: .73, aim: 1.06, range: 4.6, target: [.83, .89],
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
    lines: ['沿着灯笼望向远处，黄昏里悬着一颗小星球。两座火山还暖着，第三座已经凉了。小椅子旁留着一点玫瑰红。'],
  },
  {
    id: 'well', title: '沙漠星光水井', prompt: '摇动辘轳打一桶星光', paper: '藏在麦田深处的井', height: .88, aim: .69, range: 4.5,
    lines: ['辘轳转过半圈，井口才传出轻响。等水桶浮上来，几颗星还在水面上摇晃。',
      '走过那么多路，我原以为自己只想喝水。听见这口井的声音，才发现我也在等有人应一声。'],
  },
  {
    id: 'lamp', title: '点灯人孤岛街灯', prompt: '替点灯人点亮或熄灭街灯', paper: '一分钟一次日落', height: 1.25, aim: 1.25, range: 5.6,
    lines: ['点灯人靠着梯子打了个盹。那一分钟里，太阳落下去，街灯也没有急着亮。',
      '你替他守了一小会儿。醒来时，他先问你有没有错过晚霞。'],
  },
  {
    id: 'sheep', title: '装小羊的纸箱', prompt: '贴近圆孔听箱子里的声音', paper: '箱子里睡着一只小羊', height: .40, aim: .54, range: 3.6,
    lines: ['纸箱里响了一声很轻的铃，随后又安静下来。第三个圆孔吹出一点暖气。',
      '你把手从箱盖上收了回来。它睡得正好，等醒了再告诉你自己长什么样。'],
  },
  {
    id: 'garden', title: '五千朵玫瑰园', prompt: '沿小径走进玫瑰花谷', paper: '五千朵与唯一一朵',
    height: .69, aim: 1.50, range: 4.25, target: [ROSE_VALLEY.entrance[0] - ROSE_VALLEY.x, ROSE_VALLEY.entrance[1] - ROSE_VALLEY.z],
    lines: ['整座园子在一阵风里低下头。你想起山坡上那株玫瑰，她撑着玻璃罩的一角，也在等这一阵风。',
      '你走出围栏时，记得的还是那片早晨给她浇水时弄湿的袖口。'],
  },
  {
    id: 'chair', title: '四十四次日落的小木椅', prompt: '把椅子往后挪一点', height: .55, aim: .54, range: 3.5,
  },
];

const guide = [
  ['W A S D / 方向键', '移动'], ['拖动 / 单击场景', '环顾 / 锁定鼠标'],
  ['Shift / Space', '轻跑 / 小跳'], ['C / R', '蹲下 / 回到山坡'],
  ['E / Esc', '互动 / 释放鼠标或关纸笺'],
  ['M', '静音 / 恢复声音'], ['P', '保存麦田明信片'],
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

export function createInteractions(camera, player, audio, { isPlaying, setTime, getTime, focusScene, letterOverlay, landmarks }) {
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
    const [x, z] = story.target ?? [0, 0];
    const center = groundPosition(place.x + x, place.z + z, story.height);
    return { story, center, area: new THREE.Sphere(center, story.aim) };
  });
  const ray = new THREE.Ray();
  const direction = new THREE.Vector3();
  const toTarget = new THREE.Vector3();
  let targeted;
  let shown = '';
  let focusTarget;
  let effectTimer;

  function anyPaperOpen() {
    return dialog.open || letterOverlay.isActive;
  }

  function showCount() {
    count.textContent = `${collected.size} / ${collectable.length}`;
    tray.setAttribute('aria-label', `故事纸笺，已收集 ${collected.size} 张，共 ${collectable.length} 张`);
  }

  function showPaperContent(heading, label, contents, buttons) {
    title.textContent = heading;
    kicker.textContent = label;
    body.replaceChildren(...contents);
    actions.replaceChildren(...buttons);
  }

  function showPaper(heading, label, contents, buttons = []) {
    if (anyPaperOpen()) return;
    focusTarget = document.activeElement;
    player.clearInput();
    player.releaseLock();
    showPaperContent(heading, label, contents, buttons);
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
      if (found) {
        const button = element('button', '', { type: 'button', className: 'journal-reopen' });
        button.setAttribute('aria-label', `重读${story.paper}`);
        button.append(element('span', story.paper), element('span', '重读'));
        button.addEventListener('click', () => {
          if (story.id === 'letter') {
            dialog.close();
            letterOverlay.open(() => tray.focus({ preventScroll: true }));
          } else {
            showPaperContent(story.title, story.paper, story.lines.map(line => element('p', line)),
              [action('返回故事纸笺', openJournal, false)]);
            actions.firstElementChild?.focus();
          }
        });
        row.append(button);
      } else {
        row.append(element('span', story.title), element('span', '待寻访'));
      }
      list.append(row);
    }
    const label = `已收集 ${collected.size} / ${collectable.length} 张`;
    if (dialog.open) {
      showPaperContent('故事纸笺', label, [list], []);
      list.querySelector('button')?.focus();
    } else {
      showPaper('故事纸笺', label, [list]);
    }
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
      const { story, center, area } = sensor;
      const distance = Math.hypot(center.x - camera.position.x, center.z - camera.position.z);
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
    if (!isPlaying() || anyPaperOpen() || effectTimer || player.isMovingCamera) return;
    if (player.isSitting) {
      player.stand();
      return;
    }
    const story = pickStory();
    if (!story) return;
    if (story.id === 'chair') {
      landmarks.moveChair();
      setTime(LIGHTING[1].minutes - 4);
      player.sitForSunset();
      audio.chime(true);
      return;
    }
    if (story.paper && !collected.has(story.id)) {
      collected.add(story.id);
      try { localStorage.setItem(STORAGE, JSON.stringify([...collected])); } catch {}
      showCount();
    }
    if (story.id === 'letter') {
      letterOverlay.open(focusScene);
      return;
    }
    let delay = 0;
    let response;
    if (story.id === 'well') {
      landmarks.drawWater();
      audio.drawWater();
      delay = 1030;
    } else if (story.id === 'lamp') {
      response = landmarks.toggleLamp() ? '灯焰一点一点亮了起来。' : '灯光收进灯罩，剩下远处的星。';
      audio.chime();
      delay = 590;
    } else if (story.id === 'sheep') {
      landmarks.listenToSheep();
      audio.hearSheep();
      delay = 760;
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
    const showStory = () => {
      const lines = response ? [response, ...story.lines] : story.lines;
      showPaper(story.title, story.paper || '山坡上的星球', lines.map(line => element('p', line)), buttons);
    };
    if (delay) {
      player.clearInput();
      effectTimer = setTimeout(() => {
        effectTimer = undefined;
        if (isPlaying()) showStory();
      }, delay);
    } else {
      showStory();
      audio.chime();
    }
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
    if (letterOverlay.isActive || event.target instanceof HTMLElement && event.target.closest('input, textarea, [contenteditable]')) return;
    event.preventDefault();
    if (dialog.open) dialog.close();
    else activate();
  });
  showCount();

  return {
    get isOpen() { return anyPaperOpen() || Boolean(effectTimer); },
    update() {
      const available = isPlaying() && !anyPaperOpen() && !effectTimer;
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
