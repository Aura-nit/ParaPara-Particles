import * as THREE from 'three';
import { HandTracker } from './vision/HandTracker';
import { ParticleSystem } from './graphics/ParticleSystem';
import purpleAudioUrl from '../music/Purple.mp3';
import voidAudioUrl from '../music/void.mp3';
import redAudioUrl from '../music/red.mp3';
import blueAudioUrl from '../music/blue.mp3';
import maruAudioUrl from '../music/maru.mp3';
import pintiAudioUrl from '../music/pinti.mp3';

class FadeAudio {
  audio: HTMLAudioElement;
  fadeInterval: ReturnType<typeof setInterval> | null = null;
  constructor(url: string, loop: boolean = true) {
    this.audio = new Audio(url);
    this.audio.loop = loop;
  }

  play() {
    if (this.fadeInterval) {
      clearInterval(this.fadeInterval);
      this.fadeInterval = null;
    }
    this.audio.volume = 1;
    this.audio.play().catch(e => console.error("Audio play blocked", e));
  }

  stop() {
    if (this.fadeInterval) {
      clearInterval(this.fadeInterval);
      this.fadeInterval = null;
    }
    this.audio.pause();
    this.audio.currentTime = 0;
  }

  fadeOut(duration: number = 2000) {
    if (this.fadeInterval) return;
    if (this.audio.paused) return;
    const step = 50;
    const volumeStep = 1 / (duration / step);
    this.fadeInterval = setInterval(() => {
      if (this.audio.volume > volumeStep) {
        this.audio.volume -= volumeStep;
      } else {
        this.audio.volume = 0;
        this.audio.pause();
        this.audio.currentTime = 0;
        clearInterval(this.fadeInterval!);
        this.fadeInterval = null;
      }
    }, step);
  }
}

async function main() {
  const app = document.getElementById('app');
  const videoInput = document.getElementById('video-input') as HTMLVideoElement;
  const loading = document.getElementById('loading');

  if (!app || !videoInput) {
    console.error("Missing DOM elements");
    return;
  }

  // --- Three.js Setup ---
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(75, window.innerWidth / window.innerHeight, 0.1, 1000);
  camera.position.z = 5;

  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.setPixelRatio(window.devicePixelRatio);
  app.appendChild(renderer.domElement);

  // Resize handler
  window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
  });

  // --- Components ---
  const particleSystem = new ParticleSystem(scene);
  const handTracker = new HandTracker(videoInput);

  // --- Initialization ---
  console.log("Initializing HandTracker...");
  await handTracker.initialize();

  if (loading) {
    loading.style.display = 'none';
  }

  // --- App State ---
  type AppMode = 'MENU' | 'PLAY' | 'BATTLE';
  let currentMode: AppMode = 'MENU';

  // Menu State
  let menuSelectionTimer = 0;
  const MENU_SELECT_TIME = 60; // frames (~1 sec at 60fps) for initial selection
  const MENU_RETURN_TIME = 120; // frames (~2 sec at 60fps) for returning to menu

  // Game State
  const TARGET_TECHNIQUES = [
    { id: 'blue', name: '蒼' },
    { id: 'red', name: '赫' },
    { id: 'purple', name: '茈' },
    { id: 'domainExpansion', name: '領域展開' }
  ];
  let gameScore = 0;
  let gameTimer = 0; // seconds remaining
  let gameMaxTimer = 15; // The total time available for the current round
  let lastFrameTime = performance.now();
  let currentTargetTarget: { id: string, name: string } | null = null;
  let isGameOver = false;
  let isPinching = false; // When time is low

  // --- UI Elements ---
  const startMenuEl = document.getElementById('start-menu')!;
  const feedbackLeft = document.getElementById('feedback-left')!;
  const feedbackRight = document.getElementById('feedback-right')!;

  const battleHudEl = document.getElementById('battle-hud')!;
  const scoreDisplay = document.getElementById('score-display')!;
  const targetPrompt = document.getElementById('target-prompt')!;
  const timerBar = document.getElementById('timer-bar')!;
  const timeBonusPopup = document.getElementById('time-bonus-popup')!;

  const gameOverScreen = document.getElementById('game-over-screen')!;
  const rankingList = document.getElementById('ranking-list')!;
  const returnCountdownOverlay = document.getElementById('return-countdown-overlay')!;

  const techniqueNameEl = document.getElementById('technique-name');
  let currentTechnique = '';
  let domainTimer: ReturnType<typeof setTimeout> | null = null;
  let domainCharsContainer: HTMLDivElement | null = null;

  const purpleAudio = new FadeAudio(purpleAudioUrl);
  const voidAudio = new FadeAudio(voidAudioUrl);
  const redAudio = new FadeAudio(redAudioUrl);
  const blueAudio = new FadeAudio(blueAudioUrl);
  const maruAudio = new FadeAudio(maruAudioUrl, false);
  const pintiAudio = new FadeAudio(pintiAudioUrl, true);

  function saveScoreAndShowRanking() {
    // Basic LocalStorage Ranking
    const rankings = JSON.parse(localStorage.getItem('jujutsu-rankings') || '[]') as number[];
    if (gameScore > 0) {
      rankings.push(gameScore);
    }
    rankings.sort((a, b) => b - a);
    const top5 = rankings.slice(0, 5);
    localStorage.setItem('jujutsu-rankings', JSON.stringify(top5));

    rankingList.innerHTML = '';
    top5.forEach((score, index) => {
      const li = document.createElement('li');
      li.innerHTML = `<span>Rank ${index + 1}</span> <span>${score} pts</span>`;
      rankingList.appendChild(li);
    });
  }

  // --- Reset Ranking Logic ---
  const resetBtn = document.getElementById('reset-ranking-btn');
  if (resetBtn) {
    resetBtn.addEventListener('click', () => {
      rankingList.classList.add('fade-out');
      resetBtn.classList.add('fade-out');
      setTimeout(() => {
        localStorage.removeItem('jujutsu-rankings');
        saveScoreAndShowRanking(); // Refresh UI
        rankingList.classList.remove('fade-out');
        resetBtn.style.display = 'none'; // hide it entirely after wiping
      }, 500);
    });
  }

  function pickNewTarget() {
    let nextIdx;
    do {
      nextIdx = Math.floor(Math.random() * TARGET_TECHNIQUES.length);
    } while (currentTargetTarget && nextIdx === TARGET_TECHNIQUES.findIndex(t => t.id === currentTargetTarget!.id));

    currentTargetTarget = TARGET_TECHNIQUES[nextIdx];
    targetPrompt.textContent = currentTargetTarget.name;

    // Timer acceleration logic:
    // Base max time shrinks as score increases, making it fundamentally harder
    // starts at 15s, minimum boundary is 3s.
    gameMaxTimer = Math.max(3, 15 - gameScore * 0.8);

    // Add time back based on score, bounded by the new gameMaxTimer
    // It gets progressively harder to gain full time back.
    const timeBonus = Math.max(1.5, 8 - gameScore * 0.5);
    const previousTimer = gameTimer;
    gameTimer = Math.min(gameMaxTimer, gameTimer + timeBonus);

    const actualBonus = gameTimer - previousTimer;

    if (actualBonus > 0 && gameScore > 0) {
      timeBonusPopup.textContent = `+${actualBonus.toFixed(1)}s`;
      timeBonusPopup.classList.remove('show');
      void timeBonusPopup.offsetWidth; // trigger reflow
      timeBonusPopup.classList.add('show');

      timerBar.classList.add('flash');
      setTimeout(() => timerBar.classList.remove('flash'), 300);
    }
  }

  function startGame() {
    currentMode = 'BATTLE';
    gameScore = 0;
    gameMaxTimer = 15;
    gameTimer = 15; // Initial Survival Time
    isGameOver = false;
    isPinching = false;
    lastFrameTime = performance.now();

    startMenuEl.style.display = 'none';
    battleHudEl.style.display = 'block';
    gameOverScreen.style.display = 'none';

    scoreDisplay.textContent = `Score: 0`;
    pintiAudio.audio.pause();
    pintiAudio.audio.currentTime = 0;
    pickNewTarget();
  }

  function triggerGameOver() {
    isGameOver = true;
    battleHudEl.style.display = 'none';
    gameOverScreen.style.display = 'flex';
    document.querySelector('#game-over-screen h1')!.innerHTML = `GAME OVER<br><span style="font-size: 2rem; color: white">Score: ${gameScore}</span>`;

    // Make sure reset button is visible again if it was hidden
    if (resetBtn) {
      resetBtn.style.display = 'inline-block';
      resetBtn.classList.remove('fade-out');
    }

    saveScoreAndShowRanking();

    pintiAudio.fadeOut(1000);
    isPinching = false;

    if (currentTechnique) {
      // Force exit techniques to clean sound/UI
      currentTechnique = '';
    }
  }

  function showTechniqueName(name: string, color: string) {
    if (!techniqueNameEl) return;
    techniqueNameEl.textContent = name;
    techniqueNameEl.style.color = color;
    techniqueNameEl.style.textShadow = `
      0 0 20px ${color},
      0 0 40px ${color},
      0 0 80px ${color}
    `;
    techniqueNameEl.classList.remove('show');
    void techniqueNameEl.offsetWidth;
    techniqueNameEl.classList.add('show');
  }

  function showDomainName() {
    // Remove old container if exists
    if (domainCharsContainer) {
      domainCharsContainer.remove();
    }
    domainCharsContainer = document.createElement('div');
    domainCharsContainer.className = 'domain-chars';

    const chars = ['無', '量', '空', '処'];
    for (const ch of chars) {
      const el = document.createElement('div');
      el.className = 'domain-char';
      el.textContent = ch;
      domainCharsContainer.appendChild(el);
    }
    document.body.appendChild(domainCharsContainer);

    // Trigger animation on next frame
    requestAnimationFrame(() => {
      if (!domainCharsContainer) return;
      const charEls = domainCharsContainer.querySelectorAll('.domain-char');
      charEls.forEach(el => el.classList.add('show'));
    });

    // Clean up after animation
    setTimeout(() => {
      if (domainCharsContainer) {
        domainCharsContainer.remove();
        domainCharsContainer = null;
      }
    }, 2500);
  }

  // --- Animation Loop ---
  function animate() {
    requestAnimationFrame(animate);

    const now = performance.now();
    const dtSeconds = (now - lastFrameTime) / 1000;
    lastFrameTime = now;

    // Vision Update
    handTracker.detect();

    // Mode Handling
    if (currentMode === 'MENU') {
      if (handTracker.isLeftZone) {
        menuSelectionTimer++;
        feedbackLeft.style.width = `${Math.min(100, (menuSelectionTimer / MENU_SELECT_TIME) * 100)}%`;
        feedbackRight.style.width = '0%';
        if (menuSelectionTimer > MENU_SELECT_TIME) {
          currentMode = 'PLAY';
          startMenuEl.style.display = 'none';
          menuSelectionTimer = 0;
        }
      } else if (handTracker.isRightZone) {
        menuSelectionTimer++;
        feedbackRight.style.width = `${Math.min(100, (menuSelectionTimer / MENU_SELECT_TIME) * 100)}%`;
        feedbackLeft.style.width = '0%';
        if (menuSelectionTimer > MENU_SELECT_TIME) {
          startGame();
          menuSelectionTimer = 0;
        }
      } else {
        menuSelectionTimer = Math.max(0, menuSelectionTimer - 2); // Decay
        feedbackLeft.style.width = `${Math.min(100, (menuSelectionTimer / MENU_SELECT_TIME) * 100)}%`;
        feedbackRight.style.width = `${Math.min(100, (menuSelectionTimer / MENU_SELECT_TIME) * 100)}%`;
      }

      renderer.render(scene, camera);
      return; // Skip gameplay eval
    }

    // Global Return to Menu Logic
    if ((currentMode === 'PLAY' || (currentMode === 'BATTLE' && isGameOver)) && handTracker.isLeftZone && handTracker.isRightZone) {
      menuSelectionTimer++;

      // Visual Countdown (3 seconds)
      const timeLeft = Math.ceil((MENU_RETURN_TIME - menuSelectionTimer) / 60);
      if (timeLeft > 0) {
        returnCountdownOverlay.style.display = 'block';
        returnCountdownOverlay.textContent = timeLeft.toString();
      } else {
        returnCountdownOverlay.style.display = 'none';
      }

      if (menuSelectionTimer > MENU_RETURN_TIME) {
        currentMode = 'MENU';
        gameOverScreen.style.display = 'none';
        startMenuEl.style.display = 'flex';
        menuSelectionTimer = 0;
        feedbackLeft.style.width = '0%';
        feedbackRight.style.width = '0%';

        pintiAudio.audio.pause();
        pintiAudio.audio.currentTime = 0;
        isPinching = false;

        if (techniqueNameEl) techniqueNameEl.classList.remove('show');
        currentTechnique = '';
      }
    } else {
      menuSelectionTimer = Math.max(0, menuSelectionTimer - 2);
      if (menuSelectionTimer <= 0) {
        returnCountdownOverlay.style.display = 'none';
      }
    }

    if (currentMode === 'BATTLE' && isGameOver) {
      renderer.render(scene, camera);
      return;
    }

    // Technique Evaluation
    let newTechnique = '';

    // Priority and state locking
    // 蒼が発動中は領域展開できないようにする (Prevent Domain Expansion while Blue is active)
    if (currentTechnique === 'blue' && handTracker.isDoubleOpen) {
      newTechnique = 'blue';
    } else if (handTracker.isDomainExpansion) {
      newTechnique = 'domainExpansion';
    } else if (handTracker.isOkSign) {
      newTechnique = 'purple';
    } else if (handTracker.isDoubleOpen) {
      newTechnique = 'blue';
    } else if (handTracker.isPointing) {
      newTechnique = 'red';
    }

    // Logic Update using resolved techniques
    particleSystem.update(
      handTracker.isHandDetected,
      handTracker.isHandOpen,
      handTracker.handPosition,
      newTechnique === 'red',
      handTracker.indexFingerPosition,
      newTechnique === 'purple',
      newTechnique === 'blue',
      newTechnique === 'domainExpansion',
      handTracker.hands
    );

    // Battle Mode Logic (Timer & Score)
    if (currentMode === 'BATTLE' && !isGameOver) {
      gameTimer -= dtSeconds; // Speed up the decay explicitly if we want it to drain faster, or let the max limit constrain them.

      // Calculate width percentage relative to the *current round's* max time, 
      // or a hard absolute max (15s) so the bar visually shrinks as the game gets harder.
      const timerWidth = Math.max(0, Math.min(100, (gameTimer / 15) * 100));
      timerBar.style.width = `${timerWidth}%`;

      // Pinch Music Logic (< 50% of Max Timer left)
      if (gameTimer > 0 && gameTimer < gameMaxTimer * 0.5) {
        if (!isPinching) {
          isPinching = true;
          // Interrupt normal technique music COMPLETELY
          purpleAudio.stop();
          voidAudio.stop();
          redAudio.stop();
          blueAudio.stop();
          pintiAudio.play();
        }
      } else if (isPinching) {
        isPinching = false;
        pintiAudio.fadeOut(500);
      }

      if (gameTimer <= 0) {
        triggerGameOver();
      }

      // Check if target technique is successfully activated
      if (newTechnique && newTechnique !== currentTechnique) {
        if (currentTargetTarget && newTechnique === currentTargetTarget.id) {
          gameScore++;
          scoreDisplay.textContent = `Score: ${gameScore}`;

          targetPrompt.style.color = '#00ff00';
          setTimeout(() => { targetPrompt.style.color = 'white'; }, 500);

          maruAudio.audio.volume = 1.0; // Ensure it's loud
          maruAudio.audio.currentTime = 0;
          maruAudio.play();

          pickNewTarget();
        }
      }
    }


    if (newTechnique !== currentTechnique) {
      if (currentTechnique === 'purple') {
        purpleAudio.fadeOut(1500); // 1.5 seconds fade out
      } else if (currentTechnique === 'domainExpansion') {
        voidAudio.fadeOut(1500);
      } else if (currentTechnique === 'red') {
        redAudio.fadeOut(1500);
      } else if (currentTechnique === 'blue') {
        blueAudio.fadeOut(1500);
      }

      // If we are pinching, we want to immediately stop any outgoing audio that might have been playing
      if (isPinching) {
        purpleAudio.stop();
        voidAudio.stop();
        redAudio.stop();
        blueAudio.stop();
      }

      if (newTechnique) {
        // Clean up pending domain timer
        if (domainTimer) {
          clearTimeout(domainTimer);
          domainTimer = null;
        }

        switch (newTechnique) {
          case 'domainExpansion':
            if (currentMode === 'PLAY' || currentMode === 'BATTLE') showTechniqueName('領域展開', '#ffffff');
            if (currentMode === 'PLAY' || !isPinching) voidAudio.play();
            domainTimer = setTimeout(() => {
              if (currentMode === 'PLAY' || currentMode === 'BATTLE') showDomainName();
              domainTimer = null;
            }, 1300);
            break;
          case 'purple':
            if (currentMode === 'PLAY' || currentMode === 'BATTLE') showTechniqueName('茈', '#aa00ff');
            if (currentMode === 'PLAY' || !isPinching) purpleAudio.play();
            break;
          case 'blue':
            if (currentMode === 'PLAY' || currentMode === 'BATTLE') showTechniqueName('蒼', '#0088ff');
            if (currentMode === 'PLAY' || !isPinching) blueAudio.play();
            break;
          case 'red':
            if (currentMode === 'PLAY' || currentMode === 'BATTLE') showTechniqueName('赫', '#ff2200');
            if (currentMode === 'PLAY' || !isPinching) redAudio.play();
            break;
        }
      } else {
        if (techniqueNameEl) techniqueNameEl.classList.remove('show');
      }
    }
    currentTechnique = newTechnique;

    // Domain Expansion Effect (Background Black)
    if (currentTechnique === 'domainExpansion') {
      videoInput.style.opacity = '0';
      document.body.style.backgroundColor = 'black';
    } else {
      videoInput.style.opacity = '1';
      document.body.style.backgroundColor = 'black';
    }

    // Render
    renderer.render(scene, camera);
  }

  animate();
}

main().catch(err => console.error(err));
