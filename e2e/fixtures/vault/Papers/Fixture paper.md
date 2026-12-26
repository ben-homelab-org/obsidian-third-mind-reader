---
source: "[[Papers/fixture.pdf]]"
---

# Fixture paper

> [!enquiry]- Policy gradient methods · p.1
> <!-- tmr-anchor pdfPage:1 pdfSel:0,0,0,23 prefix:"Policy%20gradient%20methods" at:1798299996817 -->
> > Policy gradient methods
> — [[Papers/fixture.pdf#page=1&selection=0,0,0,23|p.1]]
>
> User: What is a policy gradient?
>
> Fake model: The gradient of expected reward, $\nabla_\theta J(\theta)$, estimated from samples:
>
> $$\mathbf{g} = \mathbb{E}\left[\sum_t \Psi_t \, \nabla_\theta \log \pi_\theta(a_t \mid s_t)\right]$$
>
> ```mermaid
> flowchart TD
>     A[Roll out] --> B[Weight each action]
>     B --> C[Step the parameters]
> ```
>
> | Weight | Variance |
> |---|---|
> | return | high |
> | advantage $A^\pi$ | low |
