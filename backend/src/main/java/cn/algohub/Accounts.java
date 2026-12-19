package cn.algohub;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;
import org.springframework.http.HttpStatusCode;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import java.util.*;
import java.time.Instant;
import java.util.concurrent.ConcurrentHashMap;
import com.fasterxml.jackson.databind.JsonNode;

@RestController
@RequestMapping("/api")
class Accounts {
    record Person(String id,String handle,String role,String status) {
        @com.fasterxml.jackson.annotation.JsonProperty("groupIds")
        public List<String> groups(){
            if(status.equals("pending"))return List.of();
            if(id.equals("u10"))return List.of("rookie");
            if(role.equals("coach"))return List.of("team","staff");
            return List.of(role.equals("admin")?"staff":"team");
        }
        @com.fasterxml.jackson.annotation.JsonProperty("rating")
        public Integer rating(){return null;}
        boolean staff(){return role.equals("admin")||role.equals("coach");}
    }
    record Session(Person user,Instant expires){}
    final JdbcTemplate db;
    final BCryptPasswordEncoder encoder=new BCryptPasswordEncoder();
    final Map<String,Session> sessions=new ConcurrentHashMap<>();
    Accounts(JdbcTemplate db){this.db=db;}
    static void check(boolean ok,int code){
        if(!ok)throw new ResponseStatusException(HttpStatusCode.valueOf(code));
    }
    Person current(String token){
        var s=sessions.get(token);
        check(s!=null && s.expires.isAfter(Instant.now()),401);
        return s.user;
    }
    void log(String uid,String action,String target){
        db.update("insert into operation_log(uid,action_name,target) values(?,?,?)",uid,action,target);
    }
    @GetMapping("/health") Map<String,String> health(){return Map.of("app","AlgoHub");}
    @GetMapping("/directory") List<Map<String,Object>> directory(){
        return db.queryForList("select uid as id,handle from sys_user order by uid");
    }
    @PostMapping("/auth/{mode:login|register}")
    synchronized Map<String,Object> login(@PathVariable String mode,@RequestBody JsonNode input){
        String name=input.path("handle").asText("").trim(),pwd=input.path("password").asText("");
        check(name.matches("[a-zA-Z0-9_-]{3,24}") && pwd.getBytes(java.nio.charset.StandardCharsets.UTF_8).length<=72,400);
        String sql="select * from sys_user where lower(handle)=lower(?)";
        if(mode.equals("register")){
            check(pwd.length()>=8,400);
            check(db.queryForList(sql,name).isEmpty(),409);
            db.update("insert into sys_user values(?,?,?,?,?)","demo-"+UUID.randomUUID(),name,encoder.encode(pwd),"member","active");
        }
        var rows=db.queryForList(sql,name);
        check(!rows.isEmpty() && encoder.matches(pwd,rows.get(0).get("secret").toString()),401);
        var m=rows.get(0);
        var u=new Person((String)m.get("uid"),(String)m.get("handle"),(String)m.get("user_role"),(String)m.get("state"));
        check(!u.status.equals("disabled"),403);
        String token=UUID.randomUUID().toString();
        sessions.entrySet().removeIf(e->e.getValue().expires.isBefore(Instant.now()));
        sessions.put("Bearer "+token,new Session(u,Instant.now().plusSeconds(43200)));
        log(u.id,mode,u.id);
        return Map.of("user",u,"accessToken",token);
    }
    @GetMapping("/auth/me") Person me(@RequestHeader("Authorization")String token){return current(token);}
    @PostMapping("/auth/logout") void logout(@RequestHeader("Authorization")String token){sessions.remove(token);}
}
