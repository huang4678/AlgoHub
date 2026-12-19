package cn.algohub;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.bind.annotation.*;
import org.springframework.transaction.annotation.Transactional;
import java.util.*;
import java.time.Instant;
import com.fasterxml.jackson.databind.*;
import com.fasterxml.jackson.databind.node.*;
import static cn.algohub.Accounts.check;

@RestController
@RequestMapping("/api")
class Arena {
    final JdbcTemplate db;
    final Accounts auth;
    final ObjectMapper json;
    final ReportMapper reports;
    Arena(JdbcTemplate d,Accounts a,ObjectMapper j,ReportMapper r){db=d;auth=a;json=j;reports=r;}
    ObjectNode parse(String s){
        try{return (ObjectNode)json.readTree(s);}catch(Exception e){throw new IllegalArgumentException(e);}
    }
    @GetMapping("/contests") List<ObjectNode> list(){
        return db.query("select payload from contest order by cid",(r,n)->parse(r.getString(1)));
    }
    void persist(ObjectNode c,int prev){
        String id=c.path("id").asText();
        int rev=prev+1;
        c.put("version",rev);
        if(prev==0)db.update("insert into contest values(?,?,?,?)",id,c.path("ownerId").asText(),rev,c.toString());
        else check(db.update("update contest set rev=?,payload=? where cid=? and rev=?",rev,c.toString(),id,prev)==1,409);
        db.update("delete from team_member where cid=?",id);
        db.update("delete from registration where cid=?",id);
        Set<String> taken=new HashSet<>();
        for(JsonNode team:c.path("teams")){
            String tid=team.path("id").asText(),state=team.path("status").asText();
            check(Set.of("approved","pending","rejected").contains(state),400);
            db.update("insert into registration values(?,?,?,?,?)",id,tid,team.path("name").asText(),team.path("captainId").asText(),state);
            for(JsonNode member:team.path("memberIds")){
                if(!state.equals("rejected"))check(taken.add(member.asText()),409);
                db.update("insert into team_member values(?,?,?)",id,tid,member.asText());
            }
        }
    }
    void notifyTeam(JsonNode t,String message){
        for(var member:t.path("memberIds"))db.update("insert into notification(uid,message) values(?,?)",member.asText(),message);
    }
    @Transactional
    @PostMapping("/contests/{action}")
    public ObjectNode change(@RequestHeader("Authorization") String token,@PathVariable String action,@RequestBody ObjectNode proposal){
        var u=auth.current(token);
        check(u.status().equals("active"),403);
        String id=proposal.path("id").asText();
        check(id.matches("c-[a-zA-Z0-9-]{1,56}") && proposal.path("teams").isArray(),400);
        var rows=db.queryForList("select payload from contest where cid=? for update",String.class,id);
        ObjectNode old=rows.isEmpty()?null:parse(rows.get(0));
        int rev=old==null?0:old.path("version").asInt();
        check(proposal.path("version").asInt()==rev+1,409);
        if(action.equals("signup")){
            check(old!=null && old.path("lifecycle").asText().equals("published"),404);
            var settings=old.path("settings");
            var now=Instant.now();
            check(!now.isBefore(Instant.parse(settings.path("registrationStart").asText())) && now.isBefore(Instant.parse(settings.path("registrationEnd").asText())),409);
            check(!old.path("ownerId").asText().equals(u.id()),403);
            check(proposal.path("teams").size()==old.path("teams").size()+1,409);
            var team=(ObjectNode)proposal.path("teams").get(0);
            var ids=team.path("memberIds");
            check(ids.isArray() && ids.size()>=settings.path("minTeamSize").asInt() && ids.size()<=settings.path("maxTeamSize").asInt(),400);
            check(ids.path(0).asText().equals(u.id()) && team.path("captainId").asText().equals(u.id()),403);
            check(!team.path("name").asText().isBlank() && team.path("name").asText().length()<=40,400);
            for(var uid:ids)check(db.queryForObject("select count(*) from sys_user where uid=? and state='active'",Integer.class,uid.asText())==1,400);
            team.put("status",settings.path("requireApproval").asBoolean()?"pending":"approved");
            ((ArrayNode)old.get("teams")).insert(0,team);
            ((ArrayNode)old.get("events")).addObject().put("userId",u.id()).put("handle",u.handle()).put("action","队伍报名").put("time",now.toString()).put("sensitive",false);
            proposal=old;
            notifyTeam(team,"已提交报名："+settings.path("name").asText());
        }else{
            check(u.staff() || u.role().equals("ta"),403);
            check(old==null? action.equals("create") && proposal.path("ownerId").asText().equals(u.id()) :
                old.get("ownerId").equals(proposal.get("ownerId")) && (u.staff() || old.get("ownerId").asText().equals(u.id())),403);
            check(!proposal.path("settings").path("name").asText().isBlank(),400);
            if(old!=null)for(var t:proposal.path("teams"))for(var before:old.path("teams"))
                if(t.path("id").equals(before.path("id"))&&!t.path("status").equals(before.path("status")))
                    notifyTeam(t,"报名审核："+proposal.path("settings").path("name").asText()+" / "+t.path("status").asText());
        }
        persist(proposal,rev);
        auth.log(u.id(),action,id);
        return proposal;
    }
    @GetMapping("/results/{cid}") List<Map<String,Object>> results(@PathVariable String cid){
        return db.queryForList("select r.tid,g.team_name,r.solved,r.penalty,r.award from contest_result r join registration g on g.cid=r.cid and g.tid=r.tid where r.cid=? and g.state='approved' order by r.solved desc,r.penalty,r.tid",cid);
    }
    @Transactional
    @PostMapping("/results/{cid}")
    public void score(@PathVariable String cid,@RequestHeader("Authorization")String token,@RequestBody JsonNode row){
        var user=auth.current(token);
        check(user.staff(),403);
        String tid=row.path("tid").asText();
        int solved=row.path("solved").asInt(-1),penalty=row.path("penalty").asInt(-1);
        check(solved>=0 && penalty>=0 && row.path("award").asText().length()<=50,400);
        check(db.queryForList("select tid from registration where cid=? and tid=? and state='approved' for update",cid,tid).size()==1,404);
        var c=parse(db.queryForObject("select payload from contest where cid=?",String.class,cid));
        check(solved<=c.path("slots").size(),400);
        if(db.queryForObject("select count(*) from contest_result where cid=? and tid=?",Integer.class,cid,tid)>0){
            check(row.path("overwrite").asBoolean(),409);
            db.update("delete from contest_result where cid=? and tid=?",cid,tid);
        }
        db.update("insert into contest_result values(?,?,?,?,?)",cid,tid,solved,penalty,row.path("award").asText(""));
        for(var t:c.path("teams"))if(t.path("id").asText().equals(tid))notifyTeam(t,"成绩已确认："+solved+"题");
        auth.log(user.id(),"确认成绩",tid);
    }
    @GetMapping("/messages") List<Map<String,Object>> messages(@RequestHeader("Authorization")String token){
        return db.queryForList("select * from notification where uid=? order by id desc",auth.current(token).id());
    }
    @GetMapping("/training") List<Map<String,Object>> records(@RequestHeader("Authorization")String token){
        return db.queryForList("select t.task_id,t.title,r.solved from training_task t left join training_record r on t.task_id=r.task_id and r.uid=? order by t.task_id",auth.current(token).id());
    }
    @Transactional
    @PostMapping("/training")
    public void training(@RequestHeader("Authorization")String token,@RequestBody JsonNode row){
        var u=auth.current(token);check(u.staff(),403);
        int task=row.path("task").asInt(),solved=row.path("solved").asInt(-1);
        String id=row.path("uid").asText();
        check(solved>=0 && db.queryForList("select uid from sys_user where uid=? for update",id).size()==1 && db.queryForList("select * from training_task where task_id=?",task).size()==1,400);
        db.update("delete from training_record where task_id=? and uid=?",task,id);
        db.update("insert into training_record values(?,?,?)",task,id,solved);
        auth.log(u.id(),"训练考核",id);
    }
    @GetMapping("/admin/stats") Map<String,Object> stats(@RequestHeader("Authorization")String token){
        check(auth.current(token).staff(),403);
        return Map.of("registration",reports.counts(),"training",reports.training(),"operations",db.queryForList("select * from operation_log order by id desc limit 100"));
    }
    @GetMapping(value="/admin/export",produces="text/csv;charset=UTF-8")
    String export(@RequestHeader("Authorization")String token){
        check(auth.current(token).staff(),403);
        var text=new StringBuilder("\ufeff赛事编号,报名状态,队伍数\r\n");
        for(var r:reports.counts())text.append(r.get("cid")).append(",").append(r.get("state")).append(",").append(r.get("total")).append("\r\n");
        return text.toString();
    }
}
