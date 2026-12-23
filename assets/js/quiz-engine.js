class QuizEngine extends HTMLElement {
    constructor() {
        super();
        this.quizData = null;
        this.currentStep = -1;
        this.leadInfo = { firstName: '', lastName: '', email: '', phone: '' };
        this.answers = [];
        this.currentSelection = null;
    }

    async connectedCallback() {
        const quizIdAttr = this.getAttribute('quiz-id');
        if (!quizIdAttr) {
            this.innerHTML = `<div class="surface pad qz-card"><p class="qz-note">Engine Error: Attribute 'quiz-id' is required.</p></div>`;
            return;
        }
        
        try {
            const response = await fetch('/data/quizzes.json');
            const data = await response.json();
            this.quizData = data[quizIdAttr];
            
            if (!this.quizData) {
                this.innerHTML = `<div class="surface pad qz-card"><p class="qz-note">Engine Error: Quiz ID ${quizIdAttr} not found.</p></div>`;
                return;
            }
            this.renderOnboarding();
        } catch (err) {
            console.error("Quiz Initialization Interrupted:", err);
            this.innerHTML = `<div class="surface pad qz-card"><p class="qz-note">Failed to connect to local template cache.</p></div>`;
        }
    }

    renderOnboarding() {
        this.innerHTML = `
            <div class="surface pad qz-card">
                <h2 class="qz-title">${this.quizData.webTitle}</h2>
                <p class="qz-intro">${this.quizData.introText}</p>

                <form id="quiz-lead-form" class="qz-form">
                    <div class="qz-form-row">
                        <div class="calc-field-group">
                            <label class="calc-field-label" for="quiz-firstName">First name *</label>
                            <input type="text" id="quiz-firstName" required autocomplete="given-name">
                        </div>
                        <div class="calc-field-group">
                            <label class="calc-field-label" for="quiz-lastName">Last name *</label>
                            <input type="text" id="quiz-lastName" required autocomplete="family-name">
                        </div>
                    </div>
                    <div class="calc-field-group">
                        <label class="calc-field-label" for="quiz-email">Email address *</label>
                        <input type="email" id="quiz-email" required autocomplete="email">
                    </div>
                    <div class="calc-field-group">
                        <label class="calc-field-label" for="quiz-phone">Phone number (optional)</label>
                        <input type="tel" id="quiz-phone" autocomplete="tel">
                    </div>
                    <button type="submit" class="btn btn-primary qz-start">Start assessment &rarr;</button>
                </form>
            </div>
        `;

        this.querySelector('#quiz-lead-form').addEventListener('submit', (e) => {
            e.preventDefault();
            this.leadInfo = {
                firstName: this.querySelector('#quiz-firstName').value.trim(),
                lastName: this.querySelector('#quiz-lastName').value.trim(),
                email: this.querySelector('#quiz-email').value.trim(),
                phone: this.querySelector('#quiz-phone').value.trim()
            };
            this.currentStep = 0;
            this.renderQuestion();
        });
    }

    renderQuestion() {
        if (this.currentStep >= this.quizData.questions.length) {
            this.processCalculationsAndSubmit();
            return;
        }

        if (this.quizData.scoringType === 'matrix_4quadrant') {
            this.renderMatrixTemplate();
        } else if (this.quizData.scoringType === 'score_tally') {
            this.renderTallyTemplate();
        }
    }

    renderMatrixTemplate() {
        const qObj = this.quizData.questions[this.currentStep];
        const pct = Math.round((this.currentStep / this.quizData.questions.length) * 100);
        this.currentSelection = this.answers[this.currentStep] || null;

        const btnsHtml = Array.from({length: 10}, (_, i) => i + 1).map(num => `
            <button type="button" class="btn ${this.currentSelection === num ? 'btn-primary' : 'btn-secondary'} q-btn" data-val="${num}">${num}</button>
        `).join('');

        this.innerHTML = `
            <div class="surface pad qz-card">
                <div class="qz-progress" role="progressbar" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100"><div class="qz-progress-fill"></div></div>
                <div class="text-overline qz-step">Statement ${this.currentStep + 1} of ${this.quizData.questions.length}</div>
                <h3 class="qz-prompt">&ldquo;${qObj.text}&rdquo;</h3>

                <div class="qz-scale">${btnsHtml}</div>
                <div class="qz-anchors">
                    <span class="text-overline">Completely disagree</span>
                    <span class="text-overline">Completely agree</span>
                </div>

                <div class="qz-nav">
                    <button type="button" id="q-back" class="btn btn-secondary" ${this.currentStep === 0 ? 'disabled' : ''}>&larr; Back</button>
                    <button type="button" id="q-next" class="btn btn-primary" ${this.currentSelection === null ? 'disabled' : ''}>Next &rarr;</button>
                </div>
            </div>`;

        this.bindNavEvents((btn) => this.currentSelection = parseInt(btn.getAttribute('data-val')));
    }

    renderTallyTemplate() {
        const qObj = this.quizData.questions[this.currentStep];
        const pct = Math.round((this.currentStep / this.quizData.questions.length) * 100);
        this.currentSelection = this.answers[this.currentStep] || null;

        const choices = qObj.bucket.split('|').map(c => c.trim());
        const btnsHtml = choices.map((choice, index) => {
            const pointsMatch = choice.match(/\[(\d+)\]/);
            const points = pointsMatch ? parseInt(pointsMatch[1]) : 0;
            const clearText = choice.replace(/\[\d+\]/, '').trim();
            const isActive = this.currentSelection && this.currentSelection.index === index;
            
            return `<button type="button" class="btn ${isActive ? 'btn-primary' : 'btn-secondary'} q-btn qz-choice" data-index="${index}" data-points="${points}" data-text="${clearText}">${clearText}</button>`;
        }).join('');

        this.innerHTML = `
            <div class="surface pad qz-card">
                <div class="qz-progress" role="progressbar" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100"><div class="qz-progress-fill"></div></div>
                <div class="text-overline qz-step">Question ${this.currentStep + 1} of ${this.quizData.questions.length}</div>
                <h3 class="qz-prompt">${qObj.text}</h3>

                <div class="qz-choices">${btnsHtml}</div>

                <div class="qz-nav">
                    <button type="button" id="q-back" class="btn btn-secondary" ${this.currentStep === 0 ? 'disabled' : ''}>&larr; Back</button>
                    <button type="button" id="q-next" class="btn btn-primary" ${this.currentSelection === null ? 'disabled' : ''}>Next &rarr;</button>
                </div>
            </div>`;

        this.bindNavEvents((btn) => {
            this.currentSelection = {
                index: parseInt(btn.getAttribute('data-index')),
                points: parseInt(btn.getAttribute('data-points')),
                text: btn.getAttribute('data-text')
            };
        });
    }

    bindNavEvents(selectionCallback) {
        const fill = this.querySelector('.qz-progress-fill');
        if (fill) fill.style.setProperty('--pct', Math.round((this.currentStep / this.quizData.questions.length) * 100) + '%');
        this.querySelectorAll('.q-btn').forEach(b => b.addEventListener('click', () => {
            this.querySelectorAll('.q-btn').forEach(x => {
                x.classList.remove('btn-primary');
                x.classList.add('btn-secondary');
            });
            b.classList.remove('btn-secondary');
            b.classList.add('btn-primary');
            selectionCallback(b);
            this.querySelector('#q-next').removeAttribute('disabled');
        }));

        this.querySelector('#q-next').addEventListener('click', () => {
            this.answers[this.currentStep] = this.currentSelection;
            this.currentStep++;
            this.renderQuestion();
        });

        this.querySelector('#q-back').addEventListener('click', () => {
            this.currentStep--;
            this.renderQuestion();
        });
    }

    async processCalculationsAndSubmit() {
        this.innerHTML = `<div class="surface pad qz-card"><h3 class="qz-title">Securing your blueprint&hellip;</h3></div>`;
        
        let match;
        let matchedKey;

        if (this.quizData.scoringType === 'matrix_4quadrant') {
            const tallies = { typeA: 0, typeB: 0, typeC: 0, typeD: 0, typeE: 0, typeF: 0 };
            this.quizData.questions.forEach((q, idx) => {
                const val = this.answers[idx] || 0;
                if (tallies[q.bucket] !== undefined) tallies[q.bucket] += val;
            });
            matchedKey = 'typeA';
            let maxVal = -1;
            for (const [k, v] of Object.entries(tallies)) {
                if (v > maxVal) { maxVal = v; matchedKey = k; }
            }
            match = this.quizData.routing.find(r => r.key === matchedKey) || this.quizData.routing[0];
        } 
        
        else if (this.quizData.scoringType === 'score_tally') {
            let grandTotal = 0;
            this.answers.forEach(ans => { grandTotal += (ans.points || 0); });
            match = this.quizData.routing[0];
            matchedKey = '0-0';
            for (const route of this.quizData.routing) {
                const ranges = route.key.split('-');
                if (grandTotal >= parseInt(ranges[0]) && grandTotal <= parseInt(ranges[1])) {
                    match = route;
                    matchedKey = route.key;
                    break;
                }
            }
        }

        const timestamp = new Date().toLocaleString("en-US", { timeZone: "America/Los_Angeles" });
        const combinedUserTags = this.quizData.userTags ? `${this.quizData.userTags}, ${matchedKey}` : matchedKey;
        
        // Final routing resolution
        const finalDestPath = match.url.includes('?') ? `${match.url}&` : `${match.url}?`;
        const encodedName = encodeURIComponent(this.leadInfo.firstName);
        const resultUrl = `https://myseattlesearch.com${finalDestPath}quizId=${this.quizData.id}&result=${matchedKey}&name=${encodedName}`;

        const rowData = [
            timestamp, "quiz", this.leadInfo.firstName || "", this.leadInfo.lastName || "", 
            this.leadInfo.email || "", this.leadInfo.phone || "", "", this.quizData.id || "", 
            match.heading || matchedKey, combinedUserTags, "", "", "", "", "", "", ""
        ];

        const payload = {
            quizId: this.quizData.id,
            sheetName: "Inbound",
            rowData: rowData,
            emailData: {
                to: this.leadInfo.email,
                subject: this.quizData.emailSubject || "Your Assessment Results",
                body: `Hi ${this.leadInfo.firstName},\n\nThank you for completing the ${this.quizData.name} quiz!\n\nYour result is: ${match.heading}\n${match.subheading}\n${match.details}\n\nYou can review your results and get more in depth information here: ${resultUrl}\n\nTalk soon!\n\nJoe`
            }
        };

        try {
            await fetch("https://commgateway.myseattlesearch.com/", { 
                method: 'POST', 
                headers: { 'Content-Type': 'application/json' }, 
                body: JSON.stringify(payload) 
            });
        } catch (e) {
            console.error("Gateway Bypass Active", e);
        }

        setTimeout(() => {
            window.location.href = `${finalDestPath}quizId=${this.quizData.id}&result=${matchedKey}&name=${encodedName}`;
        }, 600);
    }
}
customElements.define('quiz-engine', QuizEngine);